# Status: what has landed

Part of the build package; start at [README.md](README.md). One row per stream of [BUILD-PLAN.md](BUILD-PLAN.md).

**One writer.** The Orchestrator updates a row at the moment it pushes that stream to `dev`
([ORGAI.md](ORGAI.md) section 6). Nobody else edits this file. A run reads it first to see whether what its streams
need has landed.

States: **not started**, **in progress** (the issue is claimed), **landed** (on `dev`, CI green on that commit),
**blocked** (say on what). "Landed at" is the commit on `dev`.

The package itself is on `dev` since `6f294ad8`. The issues, #79 to #104, were created on 2026-12-11. Nothing has been
built.

## Wave 0: foundation

| Stream | Needs | State | Issue | Landed at | Note |
| --- | --- | --- | --- | --- | --- |
| F1 Tokens | nothing | landed | #79 | `46fd49dd` | CI run 48840586257 green. Open: light `--chart-s2` `#56a0fc` is 2.59:1 on `#fafbfd`, under the 3:1 SPEC section 10 claims; board value kept ([impl/F1.md](impl/F1.md)) |
| F2 Primitives | F1 | landed | #80 | `7d01b662` | CI run 49055497146 green. Kit in `styles/kit/`, `ui.css` and `controls.css` deleted; every primitive and its props in [impl/F2.md](impl/F2.md). Reviewer approved after fixes. Open: the new primitives have no page users yet; forced colours and screen-reader speech not tried; kit import order and brand lockup rules move with F6 |
| F3 Chart kit | F1 | landed | #81 | `a242c75d` | CI run 48848626292 green on `58af3993`. 13 parts and `src/shared/view/costFormat.ts`; props in [impl/F3.md](impl/F3.md). Open: Columns arrow keys under NVDA / JAWS browse mode unverified (check before P2 relies on it); nothing seen in the running app, no page uses the kit yet |
| F4 Motion | F1 | landed | #82 | `1babb43b` | CI run 48845267888 green on `9aeea1c3` (the run on `1babb43b` itself was cancelled by the next push). No page uses the new recipes yet; press scale, switch thumb and button hover timing went to F2; wiring zoom and line draw is P12's ([impl/F4.md](impl/F4.md)) |
| F6 Shell | F2 | landed | #84 | `c6c4099c` | CI run 49075725971 green on `46e56b59`. Sidebar with two groups and reorder, top bar with back and forward; frame API and requests for other streams in [impl/F6.md](impl/F6.md). Reviewer: no Critical or High. Differs from the spec: at 760 px the sidebar stays a rail (owner to confirm). Open: the + per group cannot preselect the kind until P11; shortcuts list entries; screen-reader speech, forced colours, macOS keys, pen drag not checked |
| F7 Message box and selectors | F2 | landed | #85 | `46d08ce9` | CI run 49065846378 green. One message box in three forms; props in [impl/F7.md](impl/F7.md). Reviewer: no Critical or High. Open: a selector can be opened while a live change is in flight and the choice does nothing; `stop` not wired by any page yet; dead rules left in `new-run.css` (P11) and `run.css` (P12) |
| F8 Settings frame | F2 | landed | #86 | `c00d3938` | CI run 49061216401 green. Frame API for P13 to P15 in [impl/F8.md](impl/F8.md). Differs from the spec: project search also returns app settings; the context row stays in place. Open: help text in `atlas.ts` still says "General > Advanced"; `SearchField` needs `aria-controls` |

### F5 Contracts, item by item

Items are the rows of [NEW-FUNCTIONALITY.md](NEW-FUNCTIONALITY.md) Part A.

| Item | Unblocks | State | Issue | Landed at | Note |
| --- | --- | --- | --- | --- | --- |
| A1 Selectors before the first message | P4 | landed | #83 | `e940f834` | CI run 48860770761 green. Chat takes model, effort and permission mode; the MCP and Skill helpers take model and effort only and refuse a permission mode (package default, owner may change). Contract: [impl/F5-A1-A2.md](impl/F5-A1-A2.md). Live providers unverified |
| A2 Effort on a live run | P12 | landed | #83 | `e940f834` | CI run 48860770761 green. `window.orgai.runs.setEffort`, concrete levels only (package default). Reviewed twice, no Critical or High open; live Claude rebuild unverified; open Lows in the impl note |
| A3 Schedule draft | P5 | landed | #83 | `a1ba2ffa` | CI run 49055497146 green on `7d01b662`. Security review approved, no Critical or High. Contract: [impl/F5-A3-A7.md](impl/F5-A3-A7.md). `window.orgai.drafts.schedule`; runs on the everyday model; priced drafts count toward daily and monthly caps. Open: a draft stopped before usage is reported is not counted; no output-token limit |
| A4 A schedule uses skills and connectors | P5 | landed | #83 | `a1ba2ffa` | CI run 49055497146 green on `7d01b662`. Security review approved, no Critical or High. Contract: [impl/F5-A3-A7.md](impl/F5-A3-A7.md). Team schedules only; a Chat schedule with uses is refused (package default, owner may change); uses never widen what a run may use |
| A5 Break a goal into to-dos | P6 | landed | #83 | `a1ba2ffa` | CI run 49055497146 green on `7d01b662`. Security review approved, no Critical or High. Contract: [impl/F5-A3-A7.md](impl/F5-A3-A7.md). `window.orgai.drafts.todos`; same spend rules as A3 |
| A6 Who added a to-do | P6 | landed | #83 | `a1ba2ffa` | CI run 49055497146 green on `7d01b662`. Security review approved, no Critical or High. Contract: [impl/F5-A3-A7.md](impl/F5-A3-A7.md). `TodoItem.origin`, main-owned |
| A7 Team suggestions for to-dos | P6 | landed | #83 | `a1ba2ffa` | CI run 49055497146 green on `7d01b662`. Security review approved, no Critical or High. Contract: [impl/F5-A3-A7.md](impl/F5-A3-A7.md). `window.orgai.todoSuggestions`; the tool gains `propose`, `add` stays for when the user asks (whether live models follow that is unverified) |
| A8 Project settings panes | P15 | landed | #83 | `ae1f8f86` | CI run 48845267888 green on `9aeea1c3`. Six panes with `models` and `runs`; old pane ids map; a plain `RunsSection.tsx` lifts the old rows until P15. Staffing and run caps still sit in Spending limits > Advanced for P15 to move |
| A9 What an agent is doing, as a kind | P12 | landed | #83 | `6a623ff0` | CI run 49065846378 green on `46d08ce9`. Contract: [impl/F5-A9-A12.md](impl/F5-A9-A12.md). `AgentInstance.activityKind`; one shared table in `src/shared/view/activityKind.ts` |
| A10 Run usage over time | P12 | landed | #83 | `6a623ff0` | CI run 49065846378 green on `46d08ce9`. Contract: [impl/F5-A9-A12.md](impl/F5-A9-A12.md). `RunRecord.usageSeries`, 30 s samples, 120 points; the renderer store does not apply `run.usageSeries` yet (P12) |
| A11 Plan step times | P12 | landed | #83 | `6a623ff0` | CI run 49065846378 green on `46d08ce9`. Contract: [impl/F5-A9-A12.md](impl/F5-A9-A12.md). `PlanStep.startedAt` / `endedAt`, main-owned; a reopened step keeps its first start |
| A12 Changed files with line counts | P12 | landed | #83 | `6a623ff0` | CI run 49065846378 green on `46d08ce9`. Contract: [impl/F5-A9-A12.md](impl/F5-A9-A12.md). `WorktreeInfo.changedFileStats`, 300 files, binary files without counts |

## Wave 1: pages

| Stream | Needs | State | Issue | Landed at | Note |
| --- | --- | --- | --- | --- | --- |
| P1 Home and project homes | F3, F6, F7 | landed | #87 | `f13e355c` | CI run 49089801059 green on `f13e355c`. Start run on a project home starts at once with every guard of Project.md 5.1 and falls back to New run; `CLAUDE.md` and the renderer notes updated in the same change; [impl/P1.md](impl/P1.md). Security review: block lifted. Open: owner questions (Health wording, the dropped Continue button, mini bars on tiles); live providers unverified |
| P2 Usage and Trends | F3, F6 | landed | #88 | `8f40ee31` | CI run 49085439796 green on `a7a9e2a4`. Both pages on the chart kit only; [impl/P2.md](impl/P2.md). Reviewer: no Critical or High. Not walked yet. Open: account-row rules still in `usage.css` for the shell; caps and plan limits with a real login unverified; Columns keeps its Table button as the stop before each plot (no screen reader tried) |
| P3 Needs you | F2, F6 | landed | #89 | `a4eb54e1` | CI run 49085439796 green on `a7a9e2a4`. Message client and the decision card API for P12; [impl/P3.md](impl/P3.md). Reviewer: no Critical or High. Not walked yet. Open: the visible word is still "Inbox" (SPEC section 9 item 9 says "Needs you": goes in C1); questions keep select then Submit |
| P4 Chat and helpers | F6, F7, A1 | landed | #90 | `a9149129` | CI run 49079263263 green on `07163894`. One-screen Chat and helpers in `views/ChatView.tsx`; [impl/P4.md](impl/P4.md) lists what P12 may now delete from `LiveRunView.tsx`. Reviewer: no Critical or High. Not walked yet. Open: a second Send can start a second paid session if the screen fails to show one main already started (older store pattern); helpers now send on Enter (owner to confirm) |
| P5 Schedules | F2, F3, F6, A3, A4 | landed | #91 | `f13e355c` | CI run 49089801059 green on `f13e355c`. Draft schedule, Create, Undo, the library pop-up; `--chart-s6` has no user left; [impl/P5.md](impl/P5.md). Reviewer approved. Walk: a draft shows a weekly cost and the created schedule says unknown (Medium) |
| P6 To-dos | F2, F6, A5, A6, A7 | landed | #92 | `f13e355c` | CI run 49089801059 green on `f13e355c`. Break it down, who added it, team suggestions; [impl/P6.md](impl/P6.md). Reviewer: no Critical or High. Walk: dismissing a suggestion has no Undo (Medium). Open: Open conversation plus Start session is an owner question |
| P7 History | F2, F6 | landed | #93 | `f13e355c` | CI run 49089801059 green on `f13e355c`. Day groups in one card and the detail card; [impl/P7.md](impl/P7.md). Reviewer: no Critical or High. Walk: at 1024x640 the detail sits below the list and a row click does not scroll to it (Medium). Open: Trends takes the Runs / Trends switch through `viewSwitch` (not wired yet) |
| P8 Files | F2, F6 | landed | #94 | `b2073876` | CI run 49085439796 green on `a7a9e2a4`. List beside viewer, a toolbar per file type, Present; [impl/P8.md](impl/P8.md). Reviewer: no Critical or High. Not walked yet. Open: the old outputs stylesheets stay until P12 (they style the run view output pane) |
| P9 Knowledge | F2, F6 | landed | #95 | `9d1b5f56` | CI run 49085439796 green on `a7a9e2a4`. Kit primitives only, hover cards, Show in graph; [impl/P9.md](impl/P9.md). Reviewer not blocked after two Highs fixed. Not walked yet. Open: "Used in" left out; one column below about 860 px of page width |
| P10 Team | F2, F6 | landed | #96 | `f13e355c` | CI run 49089801059 green on `f13e355c`. Role panel in four tabs, one Suggestions pop-up (the default check does not change what spends); [impl/P10.md](impl/P10.md). Reviewer not blocked after two Highs fixed. Walk: one High (at 1024x640 a click on a role shows nothing: the panel is below the fold), fix in progress |
| P11 New run and New project | F6, F7 | landed | #97 | `a7a9e2a4` | CI run 49085439796 green on `a7a9e2a4`. One-column New run with the banner box and Spending limit presets; New project on the shared form; the + per sidebar group preselects the kind; [impl/P11.md](impl/P11.md). Reviewer: no Critical or High. Not walked yet. Open: preset amounts and wording are owner questions; `new-run.css` can now be deleted (C1) |
| P12 Run view | F3, F4, F6, F7, P3, A2, A9 to A12. Its last deletions wait for P4, P8, P9 and P10 | landed | #98 | `ccec419f` | CI run on `21454503` green (2026-12-13). [impl/P12.md](impl/P12.md). Reviewer: no Critical or High. Walked: no High, ten Mediums ([ux-review-app-redesign-run-view.md](../ux-review-app-redesign-run-view.md)), fixes and the owner changes of 2026-12-13 follow. Five look-check runs used the real Claude connection by mistake |
| P13 App settings | F8 | landed | #99 | `cdd5b5b3` | CI run 49071789629 green on `7b10b10b`. Six app panes on the frame blocks; [impl/P13.md](impl/P13.md). Reviewer not blocked. Merged by hand with P15 in `settings.css` (one class name both streams added is scoped per user). Not walked yet. Open: atlas entries for the Terminal link and "Warn me at"; template Use, tile menu and Customise are owner decisions |
| P14 AI providers | F8 | landed | #100 | `22375d17` | CI run 49068240422 green on `9cc68ea2`. A tile per provider with a pop-up each; [impl/P14.md](impl/P14.md). Reviewer: no Critical or High (last Medium fix not re-reviewed). Not walked yet. Open: Costs card not built (lives in the App settings view); the old proxy key "Clear" route is gone (owner to confirm); timed test steps seen only in unit tests |
| P15 Project settings | F8, A8 | landed | #101 | `665fc9d3` | CI run 49069730713 green. Six panes on the shared cards, monthly meter, switches always shown; [impl/P15.md](impl/P15.md). Security review not blocked. "Warn me at" moved to App settings at `cdd5b5b3`. Not walked yet. Open: atlas entries for moved controls (listed in the note); only "Skip all checks" confirms a wider mode (owner question 9) |

## Wave 2: close-out

| Stream | Needs | State | Issue | Landed at | Note |
| --- | --- | --- | --- | --- | --- |
| C1 Sweep | every page stream | landed | #102 | `954aec9f` | CI run on `21454503` green (2026-12-13). 84 stylesheets and 33,840 lines (from 100 and 41,801). What remains and who still uses it: [impl/C1.md](impl/C1.md) |
| C2 Whole-app check | C1 | in progress | #103 | `69a62070` | Full `e2e:free` chain by manual dispatch, three runs: the third (run 49156371813) is green on windows-latest; on macos-15 one check failed (`run-start` "who-limit runs to the end", a click on Start that timed out; it passed there in the run before), re-run started. Five racy checks were fixed in `69a62070`. No single visual pass against the boards was done: each stream and four walks looked at their own pages |
| C3 Records | C2 | in progress | #104 | `1a58e584` | Documents updated and on dev ([impl/C3.md](impl/C3.md) has the open list). Still to do: the team skill updates (proposed to the owner), README screenshots, the CLAUDE.md line on the canvas drawer status after the owner changes |

## Added after approval (2026-12-12): the file sheet

Work added to the plan after the first issues were made ([FileSheet](pages/FileSheet.md)). The Orchestrator updates these rows
as it does the others.

| Stream or item | Needs | State | Issue | Landed at | Note |
| --- | --- | --- | --- | --- | --- |
| P16 File sheet | F2, F4, P8 for the viewers and the compact bar. P12 places it | not started | #107 | | |
| P8 Files: viewer additions (the bar in two forms, Word paper, the PDF view) | F2; A13 for the PDF view; A14 for Word page setup | not started | #106 | | Same files as P8 (#94): one claim at a time |
| A13 PDF preview | P8 viewer additions | not started | #105 | | Reviewer |
| A14 Word page setup and styles | P8 viewer additions | not started | #105 | | |
