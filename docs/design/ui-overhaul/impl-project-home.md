# UI overhaul: Project Home tab (implementation notes)

> History: replaced for layout, look, copy and motion by docs/design/app-design-system (built 2026-12). Behaviour and safety notes here still hold where CLAUDE.md or docs/agent-notes say so.

Area: the Home tab (`view === 'home'`) of a stored project. Boards: `project/ProjectHome.dc.html` (code),
`project/EngagementHome.dc.html` (engagement). Not shown for Chat or the helpers (virtual projects; App.tsx).

## Files

- `views/ProjectHomeView.tsx`: picks `CodeHome` or `EngagementHome` by `projectKindOf`.
- `components/home/`: `CodeHome.tsx`, `EngagementHome.tsx`, `HomeSection.tsx` (glass panel + h2 + link), `useHomeData.ts`
  (reads beyond the store), `startRun.ts` (open New run with text).
- `lib/projectHome.ts` (shared + code derivations), `lib/projectHomeGit.ts` (repo strip, health, nightly bar, merged
  lately, `normalizeGit`), `lib/projectHomeEngagement.ts` (purpose, facts, recent work, files, knowledge, connections,
  folders). Each has a `*.test.ts` beside it.
- `styles/home.css`: both looks. Tokens only.
- e2e: `e2e/home-checks.mjs` (shared block), called from `per-project.mjs` (code Home) and `engagement.mjs` /
  `engagement2.mjs` (engagement Home).

## Data sources (nothing is sample data)

| Section | Source |
| --- | --- |
| repo strip: folder | `project.path` (always) |
| repo strip: branch, last merge, open branches; health: unmerged, uncommitted, ahead/behind; merged lately | Corrected: `window.orgai.gitInfo.summary(projectId)` (the contract that landed; the draft said `projects.gitSummary`), feature-detected and normalised by `normalizeGit`; a build without it leaves those lines out |
| running now | newest live work run in the store: `runMarks` over its agents (state colour per agent), `planProgress`, `waitingItems`, run cost |
| health: schedule lines | `schedules.list()` `lastEntry` of this project's team schedules |
| to-dos | `todosStore` (project scope), Run = `startSessionFromTodo` (fills New run, never sends) |
| team | `project.roles` grouped by lead (`teamSummary`), `permissionMode` in plain words |
| spend this month | Corrected: `runInsights.projectSpend(projectId)` (this month, the monthly cap and a projection after 3 days); the typical run is the median of priced work runs when there are 3 or more |
| scheduled | `schedules.list()` + `lastResultText`; Corrected: a per-schedule outcome bar from `runInsights.scheduleHistory` (peek, does not clear `unread`) |
| engagement: description | `engagement.document(projectId)` (first paragraphs, markdown reduced to plain text) |
| engagement: facts | project client / `createdAt`, run summaries, outputs |
| recent work | run summaries (history merged with live runs), plan step of a running run |
| latest files | `outputsByProject` |
| knowledge | `knowledge.get` + `engagement.listNotes` via `itemsOf`, `kindCounts` |
| connections | `mcp.list(projectId)`: sign-in state and missing secrets only (a server is never called "Connected": it only starts inside a run or by Test) |
| folders | `project.path`, `allowedDirectories`, `referenceDirectories` |

## Dashboard layout (2026-11-30)

The user asked for Home to be the project's dashboard with the message box at the bottom and image paste. Built:

- `.home-page` is a column: `.home-scroll` (the tile region, the only scroller) and `.home-dock` (`HomeDock.tsx`, `flex:
  none`, never scrolls away). Tab order follows the DOM: header and tiles, then the box, Attach images, Start, then the
  code quick starts.
- Tiles: `HomeSection` is one tile chrome (`.home-tile`) in `.home-tiles`, a grid of aligned columns from the region's
  container width (1 under 600 px, 2 to 940 px, 3 to 1320 px, 4 above), rows stretch so tiles in a row share a height.
  `size="lead"` (running now, waiting on you) comes first (`order: -1`), spans two columns where there are two and has a
  state-coloured inside edge; `size="wide"` spans two (merged lately, scheduled, recent work, latest files, how to begin).
  Headline figures (`figure` prop, `--text-stat`): to-dos open, team roles (code), decisions waiting (engagement); spend
  and knowledge keep their existing figure rows, restyled to the same size. Every section, data rule, link and test id
  is kept; "to-dos" moved its "N open" note into the figure.
- Code header: the repo strip and git notes stay at the top of the tile region. Engagement header: `.eng-hero` compacted
  (title at `--text-title`, purpose clamped to three lines, facts as a small grid beside it).
- The box is the shared `Composer` on `newRunDraftKey(project.id)` with `handoff` (Start and Enter open New run, the draft
  stays, an empty draft may be handed over), `labelAs="h2"` ("> new run" / "What do you need?"), `pasteAnywhere`, and a
  one-line note "Opens New run ... Nothing is sent yet." Text and images are the same store draft New run shows, so Start
  hands over `''` (`draftAfterHandoff` changes nothing) and a quick chip is merged in by `mergeDraftText`; images are
  never dropped. Engagement Whole team / One assistant sits in Composer's mode slot and stays a one-shot `newRunMode`.
- Paste: Composer's own textarea handler, plus `pasteAnywhere` (Home and New run, `[data-paste-scope]` on each page root):
  an image pasted while focus is on a button, a tile or nowhere joins the draft; a paste in another text field, inside a
  dialog, popover or menu, or a text-only paste is left alone (`lib/composerPaste.ts`, unit tested).
- Enter: Composer's Enter (Shift+Enter new line) replaces the old Ctrl+Enter; its repeat and `enterDownElsewhere` guards
  apply, and the New run composer mounts after the press, so the same press cannot send there.

Checked: `lib/projectHome.test.ts` (`draftAfterHandoff`), `lib/composerPaste.test.ts`, `e2e/home-checks.mjs` (box docked
after scrolling the tiles to the end, tiles per row share a height, synthetic screenshot paste into the box and with focus
on a tile link, text-only paste not cancelled and a real clipboard text paste landing as text, Start opening New run with
text and thumbnails, focus in its box and no run started, engagement paste to New run), `e2e/limits-checks.mjs`
(first use tile under the header, box docked), `e2e/run-start.mjs` section P (New run paste in the box, on a setting
button, not in the limit field). Not checked: a real OS screenshot on the clipboard (the e2e pastes a synthetic
`image/png` file item), screen-reader speech, macOS.

## Behaviour

- Start boxes never start a run. "Start run" / quick chips / Enter, and the engagement "Start", open the New run page
  with the shared draft (see Dashboard layout). Engagement "One assistant" sets the one-shot store `newRunMode` (never the
  sticky `orgai.newRunMode.<projectId>`) before opening the page.
- Links: running now Open -> the run; All runs -> History; to-dos -> To-dos tab; team Edit/Open -> Team; Limits ->
  project Settings > Limits; Schedules -> `openSchedules()`; engagement Edit the description -> Settings > Engagement plan
  (`openProjectSettings`); Inbox -> `setView('inbox')`; Review -> `jumpToDecision`; file -> Files tab on that output;
  knowledge -> Knowledge tab; Connections Manage -> `openProjectMcp` (Team > Catalog).
- Motion: only the shared classes. A working agent mark pulses (`motion-pulse`, at most 12), a waiting one breathes
  (`motion-breathe`), sections that appear after their data loaded rise in (`motion-enter`, stagger from `--i`).
  Reduced motion and Pause motion stop the loops (global rules); the first paint does not animate.

## Deviations from the boards

- No "tests 42 passing" in the repo strip, no "Dependencies up to date" health line: the app does not know them.
- "Spend this month" has no limit bar. Corrected: it has a line "of $X a month" when the project has a monthly cap
  (`Project.maxMonthlyUsd` exists now; `lib/projectHome.ts`). A "Limits" link opens the project's Limits pane.
- The "> new run" box is a real text field (the board draws a placeholder line), and a hint says it opens New run.
  Since 2026-11-30 it is docked at the bottom of the page, not at the top as on the boards (user request).
- "to-dos the team left" is "to-dos" (user and team items; "from the team" marks the team's).
- Team groups come from the chart: a lead with reports heads a group; direct reports without reports share "Direct reports".
- Engagement mode toggle reads "Whole team" / "One assistant" (task text); the board's "Team / Ask one assistant" is NewRunPage's.
- Connections have no "Connect another" button; "Manage" opens Team > Catalog where connections are added.
- Facts list: For, Started, Runs, Files, Last activity, Spent (only those with data). The board's "Plan: Approved by you" is not
  built (no such state).

## Open

- Corrected: the schedule outcome bar is built on `runInsights.scheduleHistory` (the read that does not clear unread
  landed). A "nightly test" bar is not drawn: tests are not recorded, so only schedule outcomes show.
- Git sections need `gitInfo.summary`; without it the code Home shows folder, new run, running now, to-dos, team, spend
  and schedules only.
- Fraunces is not bundled (`--font-serif` falls back to the system serif stack).
- Not checked: screen reader speech, macOS/Linux, real git data in the screenshots (the call did not exist when this was written).

## Git facts shown once (copy reduction, 2026-12-01)

The code Home strip and the Health block no longer both show uncommitted files, remote state and unmerged branches.
`gitAttention` in `lib/projectHomeGit.ts` decides: a healthy or neutral fact ("none", "in step", "N ahead", an unmerged
count under 7 days old) is in the strip only; a fact that needs attention (uncommitted files above 0, behind the remote,
unmerged branches whose oldest is 7 days or older) is in Health only, as a warn line, and its strip item is left out.
Facts the repository did not answer (no repository, still loading, a missing field) draw in neither block, never as
zero or clean. Health keeps its schedule lines and is left out when empty, as before. Unit tests in
`projectHomeGit.test.ts`; `e2e/home-checks.mjs` asserts no fact is in both. Not checked: real repositories with many
branches or a remote (the mock fixture has uncommitted work and no remote).
