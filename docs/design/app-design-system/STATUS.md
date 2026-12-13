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
| F6 Shell | F2 | not started | #84 | | |
| F7 Message box and selectors | F2 | not started | #85 | | |
| F8 Settings frame | F2 | not started | #86 | | |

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
| A9 What an agent is doing, as a kind | P12 | not started | #83 | | |
| A10 Run usage over time | P12 | not started | #83 | | |
| A11 Plan step times | P12 | not started | #83 | | |
| A12 Changed files with line counts | P12 | not started | #83 | | |

## Wave 1: pages

| Stream | Needs | State | Issue | Landed at | Note |
| --- | --- | --- | --- | --- | --- |
| P1 Home and project homes | F3, F6, F7 | not started | #87 | | |
| P2 Usage and Trends | F3, F6 | not started | #88 | | |
| P3 Needs you | F2, F6 | not started | #89 | | |
| P4 Chat and helpers | F6, F7, A1 | not started | #90 | | |
| P5 Schedules | F2, F3, F6, A3, A4 | not started | #91 | | |
| P6 To-dos | F2, F6, A5, A6, A7 | not started | #92 | | |
| P7 History | F2, F6 | not started | #93 | | |
| P8 Files | F2, F6 | not started | #94 | | |
| P9 Knowledge | F2, F6 | not started | #95 | | |
| P10 Team | F2, F6 | not started | #96 | | |
| P11 New run and New project | F6, F7 | not started | #97 | | |
| P12 Run view | F3, F4, F6, F7, P3, A2, A9 to A12. Its last deletions wait for P4, P8, P9 and P10 | not started | #98 | | |
| P13 App settings | F8 | not started | #99 | | |
| P14 AI providers | F8 | not started | #100 | | |
| P15 Project settings | F8, A8 | not started | #101 | | |

## Wave 2: close-out

| Stream | Needs | State | Issue | Landed at | Note |
| --- | --- | --- | --- | --- | --- |
| C1 Sweep | every page stream | not started | #102 | | |
| C2 Whole-app check | C1 | not started | #103 | | |
| C3 Records | C2 | not started | #104 | | |

## Added after approval (2026-12-12): the file sheet

Work added to the plan after the first issues were made ([FileSheet](pages/FileSheet.md)). The Orchestrator updates these rows
as it does the others.

| Stream or item | Needs | State | Issue | Landed at | Note |
| --- | --- | --- | --- | --- | --- |
| P16 File sheet | F2, F4, P8 for the viewers and the compact bar. P12 places it | not started | #107 | | |
| P8 Files: viewer additions (the bar in two forms, Word paper, the PDF view) | F2; A13 for the PDF view; A14 for Word page setup | not started | #106 | | Same files as P8 (#94): one claim at a time |
| A13 PDF preview | P8 viewer additions | not started | #105 | | Reviewer |
| A14 Word page setup and styles | P8 viewer additions | not started | #105 | | |
