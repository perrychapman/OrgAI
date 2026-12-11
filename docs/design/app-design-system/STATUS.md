# Status: what has landed

Part of the build package; start at [README.md](README.md). One row per stream of [BUILD-PLAN.md](BUILD-PLAN.md).

**One writer.** The Orchestrator updates a row at the moment it pushes that stream to `dev`
([ORGAI.md](ORGAI.md) section 6). Nobody else edits this file. A run reads it first to see whether what its streams
need has landed.

States: **not started**, **in progress** (the issue is claimed), **landed** (on `dev`, CI green on that commit),
**blocked** (say on what). "Landed at" is the commit on `dev`.

The package itself is on `dev` since `6f294ad8`. Nothing has been built.

## Wave 0: foundation

| Stream | Needs | State | Issue | Landed at | Note |
| --- | --- | --- | --- | --- | --- |
| F1 Tokens | nothing | not started | | | |
| F2 Primitives | F1 | not started | | | |
| F3 Chart kit | F1 | not started | | | |
| F4 Motion | F1 | not started | | | |
| F6 Shell | F2 | not started | | | |
| F7 Message box and selectors | F2 | not started | | | |
| F8 Settings frame | F2 | not started | | | |

### F5 Contracts, item by item

Items are the rows of [NEW-FUNCTIONALITY.md](NEW-FUNCTIONALITY.md) Part A.

| Item | Unblocks | State | Issue | Landed at | Note |
| --- | --- | --- | --- | --- | --- |
| A1 Selectors before the first message | P4 | not started | | | |
| A2 Effort on a live run | P12 | not started | | | |
| A3 Schedule draft | P5 | not started | | | |
| A4 A schedule uses skills and connectors | P5 | not started | | | |
| A5 Break a goal into to-dos | P6 | not started | | | |
| A6 Who added a to-do | P6 | not started | | | |
| A7 Team suggestions for to-dos | P6 | not started | | | |
| A8 Project settings panes | P15 | not started | | | |
| A9 What an agent is doing, as a kind | P12 | not started | | | |
| A10 Run usage over time | P12 | not started | | | |
| A11 Plan step times | P12 | not started | | | |
| A12 Changed files with line counts | P12 | not started | | | |

## Wave 1: pages

| Stream | Needs | State | Issue | Landed at | Note |
| --- | --- | --- | --- | --- | --- |
| P1 Home and project homes | F3, F6, F7 | not started | | | |
| P2 Usage and Trends | F3, F6 | not started | | | |
| P3 Needs you | F2, F6 | not started | | | |
| P4 Chat and helpers | F6, F7, A1 | not started | | | |
| P5 Schedules | F2, F3, F6, A3, A4 | not started | | | |
| P6 To-dos | F2, F6, A5, A6, A7 | not started | | | |
| P7 History | F2, F6 | not started | | | |
| P8 Files | F2, F6 | not started | | | |
| P9 Knowledge | F2, F6 | not started | | | |
| P10 Team | F2, F6 | not started | | | |
| P11 New run and New project | F6, F7 | not started | | | |
| P12 Run view | F3, F4, F6, F7, P3, A2, A9 to A12. Its last deletions wait for P4, P8, P9 and P10 | not started | | | |
| P13 App settings | F8 | not started | | | |
| P14 AI providers | F8 | not started | | | |
| P15 Project settings | F8, A8 | not started | | | |

## Wave 2: close-out

| Stream | Needs | State | Issue | Landed at | Note |
| --- | --- | --- | --- | --- | --- |
| C1 Sweep | every page stream | not started | | | |
| C2 Whole-app check | C1 | not started | | | |
| C3 Records | C2 | not started | | | |
