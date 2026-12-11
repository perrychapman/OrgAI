# Project home, engagement (`Engagement`)

> The Home tab of an engagement: who it is for, a box that starts a run at once with the engagement's defaults, what needs the user, four figures, recent work, what the team knows, the team and the latest files.

| | |
| --- | --- |
| Screens | `../screens/Engagement.dark.jpg`, `../screens/Engagement.light.jpg` |
| Reference markup | `../reference/Engagement.html` |
| Generator | `../source/p-dash.mjs` (Engagement body), `../source/site.mjs` |
| Replaces | `src/renderer/src/components/home/EngagementHome.tsx` (344 lines), the engagement branch of `views/ProjectHomeView.tsx`, `lib/projectHomeEngagement.ts` (kept as data), `styles/home.css` `.eng-*` |
| Build stream | P1 Home and project homes, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![Engagement home, dark](../screens/Engagement.dark.jpg)

## 1. What it replaces

This page replaces the existing Engagement home. Do not keep the old layout beside it: the serif headings, the coral card (`.eng-hero`, `.eng-eyebrow`, `.eng-pill-btn`, `.eng-*`), the docked bottom composer and the old section frames are removed, not kept. It has the same order and parts as `Project.md` (SPEC section 7); the "Engagement" chip in the top bar is what marks the kind (SPEC section 9 item 1, owner yes pending). Read `Project.md` section 5.1 for Start run: everything there applies here word for word.

| Today | Where | Becomes |
| --- | --- | --- |
| Hero: "What this engagement is for", project name, purpose, "Edit the description" / "Add a description", facts list | `EngagementHome.tsx:73-102`, `lib/projectHomeEngagement.ts:83-97` (`engagementFacts`) | "What this engagement is for" card (c8) with the description and two chip rows; "For {client} · started {date} · last activity {age}" in the context row; Edit description button. |
| "Waiting on you" | `EngagementHome.tsx:106-120` (rows with a "Review" button, `eng-review`) | "Needs you" card (c4, `is-needs`) with in-place Deny and Allow once. |
| Facts: Runs, Files, Spent | `engagementFacts` | Three of the four stat tiles. |
| "Recent work" | `:126-142`, `recentRuns` | "Recent work" card (c8). |
| "Latest files" | `:146-158`, `latestFiles` | "Latest files" card (c6). |
| "What the team knows" | `:162-199`, `knowledgeHome` | Card (c4) and a stat tile. |
| "Connections", "Folders" sections | `:203-238`, `connectionRows`, `folderRows` | Chip rows inside the purpose card. |
| "The team" | `:240-262` | "Team" card (c6). |
| "How to begin" first steps (`firstUse`) | `:64-66`, `:280-294` | Not designed (section 11). |
| Docked "What do you need?" | `:296-344` (`StartDock`, `HomeDock`) | `.og-composer` ask box. |

Kept as it is: `useEngagementData`, `useProjectHistory`, `useProjectMcp` (`home/useHomeData.ts`), `loadOutputs`, `openOutputItem`, `focusRun`, `jumpToDecision`, `openProjectMcp`, `openProjectSettings(project.id, PROJECT_SETTINGS_SECTIONS.engagementPlan)` (`:62`), the draft `newRunDraftKey`, `openNewRunWith`. Root test ids `engagement-home` (`data-kind=engagement`) and `tab-home` stay.

## 2. Layout

| Row | Cards | Spans |
| --- | --- | --- |
| Context row | sentence, Edit description | |
| Ask box | `.og-composer` | c12 |
| Purpose and attention | What this engagement is for, Needs you (`is-needs`) | c8 + c4 |
| Stats | Spent so far, Runs, What the team knows, Files | c3 x 4 |
| Work | Recent work, What the team knows | c8 + c4 |
| Lists | Team, Latest files | c6 + c6 |

Breakpoints as `Project.md`. A card with nothing to say is not drawn; Needs you is not drawn at zero. With no runs and no files the page shows the first-steps content (section 11).

## 3. Elements

### Top bar and context row

Top bar: back and forward, `h1` "Birch Street Clinic tax review", chip "Engagement", tabs Home (active), Live, History, Files, Knowledge, To-dos (1), Team, Settings (Knowledge sits between Files and To-dos for engagements only, `App.tsx:171`). No "Needs you" chip is drawn on the board because it would repeat the card: the chip rule stays as in `Shell.md` (drawn when N > 0 except on Live and on Team with nothing waiting); the board omits it, so confirm in section 11.

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| Sentence | `.og-sum` | "For **Birch Street Clinic** · started 10 Dec · last activity 1 min ago": client (`project.client`, plain text), `createdAt` date (`formatDate`), last activity (`relativeTime` of the newest run end or file update) | Facts exist only with data (`engagementFacts`). No client: the "For" part is left out. |
| Edit description | `.og-btn` | "Edit description" | `openProjectSettings(project.id, PROJECT_SETTINGS_SECTIONS.engagementPlan)` (`EngagementHome.tsx:62`). Test id `eng-edit-description`. With no description the label is "Add a description" (today `:88-90`). |

### Ask box

As `Project.md` section 3, with these differences.

| Element | Shows | Behaviour |
| --- | --- | --- |
| Placeholder | "What do you need?" (today the label; the placeholders are "Describe a piece of work" and "Ask a question or give a small task", `EngagementHome.tsx:322`) | The board's text becomes the placeholder; keep the two mode placeholders as the box's accessible name. |
| Chips | "Whole team · 5 roles", "Opus 5.5 lead", "Asks before risky actions", "No run limit" (`project.maxBudgetUsd` unset) | Read-only, the engagement's defaults. |
| Who does it (not on the board) | Today a two-button toggle "Whole team" / "One assistant" (`eng-mode-team`, `eng-mode-ask`, `aria-pressed`, `:306-318`) with the note "One assistant · works with this engagement's folders, services and skills" | Not designed: keep it. Proposal: the first chip is a two-option selector (Whole team · 5 roles / One assistant). In One assistant mode Start run passes `team: 'single'` to `startRun` (an Ask run on the engagement's connection, `NewRunPage.tsx:355-357`) and the placeholder and chips change; spend guards are identical. |
| Configure run | "Configure run" | `openNewRunWith(project.id, '', mode)`: opens New run in the chosen mode (one-shot `setNewRunMode`, `startRun.ts:19`). Test id `eng-configure-run` (new). |
| Start run | "Start run" (today "Start", `eng-start-button`) | Starts at once with defaults: `Project.md` section 5.1, including per-run limit, daily and monthly caps, key-repeat guard and the visible refusal. Test id `eng-start-button` stays. |

### What this engagement is for (c8) and Needs you (c4)

| Card | Shows | Behaviour |
| --- | --- | --- |
| Purpose | Header "What this engagement is for"; one paragraph (`purposeOf(document)`, `eng-purpose`); an `.og-line` of chips: "birch-street-clinic · team writes here", "birch-source-documents · read only", "No connections yet" | Paragraph is the user's own words: plain text. Chips come from `folderRows(project)` (name, access: writable or read only) and `connectionRows(mcp)` (connected services); read-only chips. With no description: "No description yet." (`eng-purpose`). Today's Connections "Manage" link (`eng-manage-connections`, `openProjectMcp(project.id)`) and the folder rows' title attribute (full path) are not on the board: keep, make the connection chip a button that opens `openProjectMcp`, and keep the full path as the chip's `title`. |
| Needs you | Header, count, "Open all" (Inbox). Row: "Draft the partner draw sch..." (ellipsis), meta "Analyst wants to write a file · 4m", Deny, Allow once | `waitingItems(r, 'engagement')` for this project's runs (`EngagementHome.tsx:50-51`). Today each row has one "Review" button that jumps to the decision (`jumpToDecision(project.id, w.runId, w.key)`); the board answers in place as on Home: reuse `NeedsInline`. Title can be long: one line, ellipsis, full text in `title`. Test ids `eng-waiting`, `eng-review` (kept for the jump) plus the Home ids `dash-needs-allow`, `dash-needs-deny`. |

### Stat tiles (c3 x 4)

| Label | Value | Second line | Picture | Source |
| --- | --- | --- | --- | --- |
| Spent so far | `$21.90` | "No limit set" (or "41% of the $X limit" with a meter) | none | `engagementFacts` `Spent` (`costView(sumCosts(...))`); unknown prices give "$21.90+" or "Not priced", never $0 |
| Runs | `4` | "2 finished, 2 stopped" | `.og-marks` last runs (finished circle, stopped ring) | work runs of `useProjectHistory` |
| What the team knows | `11` | "11 added this week" (up arrow) | `.og-spark` of cumulative items | `knowledgeHome(items, now)`; test id `eng-knowledge-count` |
| Files | `3` | "1 open note" | none | `latestFiles`/outputs count and open notes (`outputsByProject`) |

### Recent work (c8) and What the team knows (c4)

| Card | Row | Behaviour |
| --- | --- | --- |
| Recent work | `a.og-row`: title, meta "2 agents · 1 min ago", `.og-status` (Finished, Stopped), mono cost "$0.57" | `recentRuns(inputs, now)`. Link "All runs" opens History (`eng-all-runs`). Row opens the run (`focusRun`, `eng-run`, `data-tone`). Cost unknown: "Not priced", never $0. |
| What the team knows | `a.og-row`: item title (plain text), meta "Risk · 1 min ago" (kind and age) | Link "Open Knowledge" (`setView('knowledge')`, `eng-open-knowledge`). Rows open Knowledge. Kind marks (`KindMark`) are not on the board: Not designed, keep a small kind mark before the meta or drop it with the owner's yes. The "Add to what the team knows" pill (`eng-add-knowledge`, `:196-198`) is not on the board: keep it as the card's footer link. |

### Team (c6) and Latest files (c6)

| Card | Row | Behaviour |
| --- | --- | --- |
| Team | `.og-row` with `.og-avatar`, role name, meta "Opus 5.5 · asks before risky actions" for the root and the model for others | Count badge, link "Open" (`setView('team')`, `eng-open-team`). The groups and the one-line team note (`eng-team-line`) are folded into the meta; group squares are Not designed. |
| Latest files | `a.og-row`: file title, meta "Word · v2 · 1 open note", mono age "1m" | Link "All files" (`setView('outputs')`, `eng-all-files`). Row opens the file: `openOutputItem({ projectId, outputId })` (`eng-file`). |

## 4. Interactions

| Interaction | Result | Calls | Status |
| --- | --- | --- | --- |
| Start run (button, Enter, Ctrl/Cmd+Enter) | Starts a run now with the engagement's defaults and opens Live | `startRunWithDefaults` over `startRun` | **Changed** (today opens New run) |
| Configure run | Opens New run with the draft and mode | `openNewRunWith` | **Changed** |
| Mode choice (Whole team / One assistant) | Sets the mode for Start run and Configure run | local state | **Exists** (`EngagementHome.tsx:299-318`), placement **Changed** |
| Edit description | Settings engagement plan | `openProjectSettings` | **Exists** |
| Deny / Allow once | Answers in place | `NeedsInline` | **Changed** (was Review) |
| Open all, All runs, Open Knowledge, Open, All files | Navigate | `setView` | **Exists** |
| Click a run, file, knowledge row | Open it | `focusRun`, `openOutputItem`, `setView('knowledge')` | **Exists** |
| Add to what the team knows | Opens Knowledge | `setView('knowledge')` | **Exists** |
| Connections chip | Manage connections | `openProjectMcp(project.id)` | **Exists** |

## 5. New functionality

- **Start run starts at once**: the same owner decision, the same renderer-only change and the same guards as `Project.md` section 5.1 (per-run limit, daily and monthly caps, key-repeat guard, a visible refusal when a cap is spent). `CLAUDE.md`, `docs/agent-notes/renderer.md` and the Home checks change in the same change; the Reviewer is required. Engagement-specific points: One assistant mode starts a single-assistant run (`team: 'single'`) under the same caps; an engagement with setup pending opens New run instead.
- **Needs you answered in place** on an engagement home: renderer only; reuses `NeedsInline`.
- **Context-row sentence, stat tiles, chips**: renderer only; all figures derive from data the page reads today.
- No shared type, IPC or main change.

## 6. Copy

| String | Note |
| --- | --- |
| Birch Street Clinic tax review, Engagement | data, chip |
| For Birch Street Clinic · started 10 Dec · last activity 1 min ago | |
| Edit description | "Add a description" when empty; today "Edit the description" |
| What do you need? | |
| Whole team · 5 roles, Opus 5.5 lead, Asks before risky actions, No run limit | code says "Ask before risky actions" |
| Ctrl Enter, Configure run, Start run | today "Start" |
| What this engagement is for | |
| birch-street-clinic · team writes here; birch-source-documents · read only; No connections yet | chip patterns |
| Needs you, Open all, Deny, Allow once | today "Waiting on you", "Review" |
| Spent so far, No limit set; Runs, 2 finished, 2 stopped; What the team knows, 11 added this week; Files, 1 open note | |
| Recent work, All runs, Finished, Stopped | |
| What the team knows, Open Knowledge | |
| Team, Open; Latest files, All files | |

## 7. Motion

From `../SPEC.md` 14.4 "Engagement home":

| What moves | How | Recipe |
| --- | --- | --- |
| Page | cards rise in reading order; charts draw once | `motion-arrive-band`, `motion-draw-*` |
| New question | row rises in with a ring; the count pings | `motion-enter`, `motion-ring`, `motion-ping` |
| Answered | fades out, rows close up | `motion-exit`, `motion-collapse` |

The Start run press and Live fade are as `Project.md` section 7. Replaces today's `motion-lift` on file rows (`EngagementHome.tsx:150`) with the shared tile and row hover.

## 8. Accessibility

- As `Project.md` section 8. Needs you rows never take focus; the ask box keeps its accessible name per mode (`fieldLabel`); the mode control is a labelled group ("Who does it", `aria-pressed`) or a selector with the current option ticked.
- Descriptions, knowledge titles, file names, run titles and client names are the user's or agents' text: plain text only.
- Reading order: context row, ask box, purpose, Needs you, stats, recent work, knowledge, team, files.

## 9. Tests

| Script | What it drives | Update |
| --- | --- | --- |
| `e2e/engagement.mjs`, `e2e/engagement2.mjs` | engagement Home through `engagementHomeChecks` in `e2e/home-checks.mjs`: `engagement-home`, `eng-about`, `eng-purpose`, `eng-edit-description`, `eng-facts`, `eng-waiting`, `eng-review`, `eng-recent`, `eng-run`, `eng-files`, `eng-file`, `eng-knowledge`, `eng-knowledge-count`, `eng-add-knowledge`, `eng-connections`, `eng-folders`, `eng-team`, `eng-start`, `eng-start-text`, `eng-start-button`, `eng-mode-team`, `eng-mode-ask`, `eng-start-who` | Rewrite: Start run starts a run, Configure run is the old hand-off; `eng-facts`, `eng-connections`, `eng-folders`, `eng-first-steps` change with their new homes; `engagement2.mjs:398-409` History > Trends is `Trends.md`. |
| `e2e/limits-checks.mjs` | references `eng-` ids | check |
| `e2e/run-start.mjs` | Enter key-repeat guard on New run | add an engagement variant with `home-checks` |
| Unit tests | `lib/projectHomeEngagement.test.ts` | add the context-row sentence, the Runs tile text and the done/stopped counts; add `startRunWithDefaults` tests with `team: 'single'` |

## 10. Done when

- [ ] At 1440 px and 760 px, dark and light, the page matches `../screens/Engagement.*.jpg`.
- [ ] Every element in section 3 is present; kept-but-not-drawn items are placed.
- [ ] Start run starts at once under the caps, per-run limit and key-repeat guard, with a visible refusal; Configure run opens New run; One assistant mode works for both.
- [ ] Needs you answers in place; the pill count, top bar chip and sidebar badge agree.
- [ ] No serif heading, coral card or `.eng-*` class remains.
- [ ] Reviewer pass recorded; tests in section 9 updated and passing; `npm run typecheck` clean.

## 11. Not designed or not verified

Not designed: keep today's behaviour.

- First use (no runs, no files): today the main column shows "How to begin" steps (`eng-first-steps`, `eng-first-*`, `EngagementHome.tsx:280-294`); the board shows only a populated page. Keep the steps in the c8 slot under the purpose card.
- The One assistant mode control and note, the Connections "Manage" link, folder path titles, the Add to what the team knows pill, kind marks in Knowledge rows.
- Whether the top bar "Needs you" chip is drawn on this page (the board omits it; `Shell.md` rule says yes when N > 0).
- Loading and failure lines of each card; a failed knowledge or notes read draws no fact today.
- The explanation text "Opens New run. Nothing is sent yet." (`EngagementHome.tsx:339`) must go; it is false after the change.

Open questions: owner yes for SPEC section 9 item 1 (no serif, no coral); whether Home's "Review" jump should survive for long decisions (proposal: an Answer button opens the Inbox when the decision needs more than Allow or Deny). Not verified: engagement `waitingItems(r, 'engagement')` labels fit a two-button row; the exact data source of "open note" count. Line numbers cite commit `7d48c13e`.
