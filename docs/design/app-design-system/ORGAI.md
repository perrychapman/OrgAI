# Building this with OrgAI

Part of the build package; start at [README.md](README.md). OrgAI's own team, the one in `.orgai/`, builds this
design. This page maps [BUILD-PLAN.md](BUILD-PLAN.md) onto that team: who does what, how to start each run, what the
gate is, and where the team's skills and this package say different things.

Read against `.orgai/team.json`, `.orgai/agents/*.md` and `.orgai/skills/*` on `dev` at `2f7c9f8a`. No run has been
started from it: everything here is a reading of those files, not something a run confirmed.

## 1. Who does what

| Role | In this build |
| --- | --- |
| **Orchestrator** | Starts each run from the prompt in section 3. The lane is always **Feature**. Routes streams to the two leads, runs the gate, pushes `dev`, checks that push's CI, and keeps [STATUS.md](STATUS.md). It does not break the work down again: BUILD-PLAN.md is the task list (section 5, first row). |
| **UI Lead** | Owns F1 to F4, F6 to F8, every page stream and C1. Gives each stream to UI Engineers as briefs whose file list is the stream's "Owns" column, and merges their reports into its own worktree. |
| **UI Engineer** | Builds one stream, or one part of a large one (F2, P12, P10, P8). Edits only the files in its brief. |
| **Runtime Lead**, **Runtime Engineer** | Own **F5 Contracts**: every item in [NEW-FUNCTIONALITY.md](NEW-FUNCTIONALITY.md) Part A, one item at a time, types in `src/shared/types.ts` first. No UI role edits `src/shared`, `src/main` or `src/preload`. |
| **Adapter Engineer** | Only where an F5 item needs a change in `claude*`, `codex*` or `mock.ts`. Likely: A2 (effort on a live run) and any new `[mock:...]` marker a page's e2e script needs to reach a state. A page stream asks for the marker; it does not fake the data in the renderer. |
| **Product Designer** | Answers a gap or a contradiction in a spec by correcting the spec in this folder. Never edits source. Does not make new tokens, a new brief or a new structure (section 5). |
| **UX Evaluator** | Before the build, reviews the specs that add a screen, a setting or a way in: F6 (sidebar groups, back and forward), F8 with P13 to P15 (settings), P4 (one-screen Chat), P5 (the ask box), P6. `src/shared/view/atlas.ts` is its list of surfaces; item A8 changes it. |
| **UX Researcher** | Walks each page stream after it lands: 1024x640 and 1600x1000, dark and light, one keyboard pass. The walk before the change is not needed, because the design is already approved. |
| **Reviewer** | Every stream, before hand-back: the UI Lead's rule asks for a pass on interactive UI, and every stream here is interactive UI. Where BUILD-PLAN.md marks a stream **Reviewer** (F5, P1, P10, P15) the change touches spending or permissions, and the pass is the security review. Critical and High findings block. |
| **QA Engineer** | Gates each stream once it is merged in the lead's worktree, and runs C2 (the whole-app check). |
| **Repo Steward** | One issue per stream: claims it before work, keeps the heartbeat, closes it when the stream is on `dev` with green CI. Reads CI after each push. |
| Scene Engineer, Technical Artist | Not used. Pocket Office and Factory Floor are out of scope; only the chrome around them changes, and P12 owns that. |
| Researcher, Marketer | Not used. C3 may ask the Marketer for the README media. |

## 2. The runs

One run cannot build all of it. `team.json` allows 16 reports at once (`maxConcurrentSubagents`), each writer gets its
own worktree (`isolateWriters`), and a lead merges every report into its own worktree before the Orchestrator gates and
pushes. A stream also needs its Reviewer pass and its walk. So start the work as a series of runs, in this order:

| Run | Streams | Leads | Why this grouping |
| --- | --- | --- | --- |
| 1 | F1; F5 item A8 | UI Lead; Runtime Lead | Everything waits for F1. A8 (the list of settings panes) unblocks P15. |
| 2 | F2 (two engineers), F3, F4; F5 items A1 to A7 and A9 to A12 | UI Lead; Runtime Lead | Needs F1. F5 runs beside the others and touches no renderer file. |
| 3 | F6, F7, F8 | UI Lead | Needs F2. |
| 4 | P1, P2, P3, P4, P11 | UI Lead | The pages used every day. P3 (decision cards) and P4 (Chat) must land before P12. |
| 5 | P5, P6, P7, P8, P9, P10 | UI Lead | The project tabs. P8, P9 and P10 stop using `CanvasFrame` and `SidePanel` before P12 deletes them. |
| 6 | P12, P13, P14, P15 | UI Lead | The run view goes last because it depends on runs 4 and 5. The three settings streams need only F8. |
| 7 | C1, C2, C3 | UI Lead, QA Engineer | Needs every page stream. |

Runs 4 and 5 do not depend on each other and can be started together as two runs, and P13 to P15 can join either.
Only P12 has to wait. If more than one run is going, the issue claims are what keep them apart
(`CONTRIBUTING.md` "Work tracking"), and no run pushes on top of a red `dev` except to fix it.

A stream whose "Needs" column names an F5 item that has not landed builds everything else and leaves that part for the
item ([NEW-FUNCTIONALITY.md](NEW-FUNCTIONALITY.md) says what to show until then).

Every run spends. Nothing in this package asks for a check that spends tokens (`scripts/smoke-*`, `e2e/setup.mjs`,
`e2e/history.mjs`, `e2e/worktree.mjs`); those still need the owner's consent each time.

## 3. The prompt for a run

Paste this into New run on the OrgAI project, with the streams of the run filled in:

```text
Build these streams of the app redesign in docs/design/app-design-system, in parallel: <ids, names and issue numbers>.
Follow ORGAI.md in that folder. This design replaces the existing UI for these pages.
In parallel means: start now every named stream whose needs are landed in STATUS.md, all briefs in one message, at least one engineer per stream, each in its own worktree with only the files its stream owns. Do not wait for one stream before starting another. Start a waiting stream as soon as what it needs is on dev.
Land streams on dev one at a time, each after its own gate. A finished stream does not wait for a slower one.
Stop when these streams are on dev with CI green, STATUS.md is updated and the pages that landed have been walked. Start no other stream.
```

Keep the last line. `team.json` lets a run continue on its own up to 40 times (`autoContinue`, `maxAutoContinues`), so
without it the Orchestrator can carry on into the next run's streams.

What the Orchestrator does with it:

1. Names the lane, **Feature**, in the first plan step. Reads [README.md](README.md), this page, the streams' rows in
   [BUILD-PLAN.md](BUILD-PLAN.md) and [STATUS.md](STATUS.md). A stream whose "Needs" are all marked landed in STATUS.md
   starts now. A stream that needs another stream named in the same prompt waits for it. A stream that needs something
   neither landed nor named is not started, and the Orchestrator says so.
2. Has the Repo Steward claim the issue of each stream that starts now, and of each waiting stream when it starts.
3. Sends every stream that starts now to its lead in one message (the UI Lead and the Runtime Lead in the same
   message when both have work), each with: its row in BUILD-PLAN.md (the "Owns" column is the file list), its spec
   files, [FOUNDATIONS.md](FOUNDATIONS.md), [CSS-MIGRATION.md](CSS-MIGRATION.md) for what to delete, and the rows of
   BUILD-PLAN.md section 9.1 that name the stream (code that changed after the specs were written).
4. The lead briefs the engineers of all its streams in one message. Each engineer follows README.md section 3 and
   reports as `verify-and-report` asks.
5. For each stream as its reports come in: the lead merges them into its own worktree, then the Reviewer pass, then
   the QA Engineer's gate on that stream (section 4).
6. The Orchestrator pushes `dev` for that stream, checks that push's CI, updates the stream's row in STATUS.md, and
   has the Steward close the issue once CI is green. Then it starts any named stream that was waiting for this one.
7. The UX Researcher walks the pages that landed. High findings become issues before the next run starts.

### Streams in parallel

The plan was written for this: one owner per file, so two streams never edit the same file
([BUILD-PLAN.md](BUILD-PLAN.md) section 2). The prompt still has to ask for it, because a role may otherwise take the
streams one after another. What holds while several streams are being built:

- **Start together.** Every stream that can start is briefed in the same message as the others. Nothing waits for a
  stream it does not need.
- **Apart while building.** Each engineer works in its own worktree (`isolateWriters`) and edits only the files in its
  stream's "Owns" column. A change needed in another stream's file is asked of that stream's owner.
- **F5 is the exception inside itself.** It runs beside the renderer streams, but its items go one at a time, because
  they share the hot files (section 7).
- **One push at a time.** Streams land on `dev` one after another, each rebased on `dev` and gated first. A red `dev`
  stops every push except the fix.
- **Sixteen reports at once.** That is the project's limit (`maxConcurrentSubagents`). When it is reached, a brief
  waits and starts when a report ends. No limit per role and no limit on the reports one run may start is set
  (read from the team files and the app's project record on 2026-12-11).
- **One writer for STATUS.md**, the Orchestrator, as each stream lands (section 6).

Dependent streams can be named in one prompt: for all of wave 0 the Orchestrator starts F1 and F5, then F2, F3 and F4
when F1 is on `dev`, then F6, F7 and F8 when F2 is. The runs in section 2 are smaller on purpose: a shorter run is
easier to follow and to stop.

## 4. The gate, in this team's terms

The local gate is `verify-and-report`: `npm run typecheck`, the whole unit suite, `npm run build`, then only the e2e
scripts in the stream's "Run" column. The full `e2e:free` chain runs in CI.

- **Build before e2e.** The scripts drive the built app. A worktree needs its own `node_modules` before it can build.
- **Logged-out second pass.** CI has no login. A stream that touches connections, models, role model pickers, usage or
  tab-stop counts (F7, F8, P2, P10, P13, P14, P15) runs its scripts a second time with `CLAUDE_CONFIG_DIR` set to an
  empty temporary folder, as `verify-and-report` says.
- **Sizes.** Compare with the screenshots at 1440 px wide, then look at 1024x640 and 1600x1000 (the team's two sizes)
  and at 760 px (the stacked layout), in dark and in light, with reduced motion on. The boards were drawn at 1440. At
  1024x640 and 1600x1000 the 50 reference pages were loaded by script and none has content cut off or pushed past the
  right edge; nobody looked at them by eye at those sizes, and the 640 px height was not judged.
- **Selectors move with the page.** `data-testid` values stay; update the e2e scripts in the same change. A new folder
  or a moved file gets its rule in `scripts/e2e-select.mjs`.
- **Report.** Result, every file touched, each check and its result, how each claim was checked, open items.

## 5. Where the team's skills and this package differ

The skills describe the app as it is today. Until C3 updates them, this is which one to follow:

| Skill | What it says | For this build |
| --- | --- | --- |
| `brief-to-tasks` (Orchestrator) | Reads `.design/*/DESIGN_BRIEF.md`, writes `TASKS.md` | Do not use it here. There is no `.design/` folder on purpose: this folder is the brief and BUILD-PLAN.md is the task list. |
| `design-brief`, `design-tokens`, `information-architecture` (Product Designer, UX Evaluator) | Interview, then write a brief, a token file or a structure under `.design/` | Not used. The tokens are fixed ([FOUNDATIONS.md](FOUNDATIONS.md) section 1) and the structure is approved. `design-tokens` "choose an aesthetic" does not apply. |
| `frontend-design` | "Extend the visual system, do not introduce a new aesthetic" | Holds for colour and feel, which do not change. It does not mean keep the old layouts: page layouts and page styles are replaced ([README.md](README.md) section 1). |
| `frontend-design` | Read `docs/design/spec.md` and the feature's own document first | For these pages the feature's document is this folder, and it wins over `spec.md` for layout, look, copy and motion. |
| `frontend-design` | The list of controls in `components/ui` | Right until F2 lands. After that the list is [FOUNDATIONS.md](FOUNDATIONS.md) section 2. |
| `frontend-design` | Decision cards go in `FrameTray`; `CanvasFrame` and `SidePanel` are the layout parts | Right until P12 lands; P12 replaces those parts ([pages/Live.md](pages/Live.md)). The rule behind it stays: nothing covers the canvas but its own controls. |
| `frontend-design` | Icons are lucide-react through `Icon`, never text glyphs | Holds. The reference markup draws icons as inline SVG and a few text marks (a caret, a tick). Build them with `Icon`. |
| `frontend-design`, `ux-walkthrough` | Look at 1024x640 and 1600x1000 | Holds, plus 1440 px (the screenshots) and 760 px (section 4). |
| `motion-design` | Never animate layout; one transition of 120 to 200 ms; selection never animates; a breathing loop of 2.4 to 3.2 s | Older than the app's own motion system. `styles/motion.css` already allows a height collapse for disclosures and has 260 ms and 480 ms tokens. Follow [MOTION.md](MOTION.md) and the tokens. What still holds without change: tokens only, transform and opacity apart from that one collapse, everything off under reduced motion, state never carried by motion alone. |
| `micro-visualisation` | No chart library; tokens only; unknown is not zero; every chart has a text alternative and a keyboard readout; never a pie | All of it holds, and [pages/Charts.md](pages/Charts.md) is built on it. The components it names (`UsageBar`, `SpendBar`, `ActivityStrip`) are replaced by F3's parts. |
| `better-accessibility`, `interface-review`, `verify-and-report`, `run-desktop`, `break-ui` | | Used as they are. |

Where a skill and this package still disagree after this table, the package wins for layout, look, copy and motion,
and `CLAUDE.md` with `docs/agent-notes/*` wins for behaviour and safety.

## 6. Records while the work is going

Fifteen streams cannot all edit `CLAUDE.md`, `.orgai/ARCHITECTURE.md` and `docs/agent-notes/renderer.md` at once: the
first two are hot files. So:

- **Each stream writes one new file**, `impl/<stream id>.md` in this folder, from [impl/_TEMPLATE.md](impl/_TEMPLATE.md):
  what was built, what was deleted, where it differs from the spec and why, how each fact was checked, what is open.
  A new file never collides with another stream's.
- **[STATUS.md](STATUS.md) has one writer**, the Orchestrator, at the moment it pushes a stream to `dev`. A later run
  reads it to know what has landed; runs do not share a memory.
- **A foundation stream that changes a convention every later stream reads** (F1 tokens, F2 primitives, F3 chart parts,
  F4 motion) updates its own section of `.orgai/ARCHITECTURE.md` in the same change, under the hot-file claim. Page
  streams do not touch the hot files.
- **C3 folds the rest in**: `CLAUDE.md`, `.orgai/ARCHITECTURE.md` "Renderer UI", `docs/agent-notes/renderer.md`, the
  three skills in section 5 that describe the old UI (proposed to the owner, since they are team files), and the
  design documents this package replaces, marked as history.
- **The in-app help.** `README.md`, `docs/how-it-works.md` and the files directly in `docs/design/` are built into the
  app as its own reference (`src/main/reference/docs.ts`). This folder is one level down and is not built in. Keep it
  there. C3 updates the built-in documents that describe screens, and `e2e/self-help.mjs` checks them.

## 7. Issues

One issue per stream, 26 in all: **#79 (F1) to #104 (C3)**, created on 2026-12-11 at the owner's request.
[STATUS.md](STATUS.md) gives the number for each stream. Each follows the Task form: the title is "App redesign", the
stream's id and its name; the body is the stream's row in BUILD-PLAN.md with its specs, files, acceptance criteria and
verification plan, and names the issues it needs by number. Labels: `enhancement`, `status: ready`, `priority: p2` and
`area: renderer` (`area: main-runtime` for F5, `area: docs` as well for C3). The priority is a starting value for the
owner to change. From here the Repo Steward claims, updates and closes them without a new request.

F5 is one issue for twelve items. Claim one item at a time, with only that item's files, so the hot files are not held
for the whole stream.

## 8. What is not known

- No run has been started from this page. The grouping in section 2 is a suggestion from the team files, not a measured
  limit.
- How long a stream takes and what it costs is not estimated anywhere in this package.
- Whether several runs on this project at once behave well under this much parallel merging has not been tried.
- Parallel streams inside one run have not been tried either. Two points are open: whether a lead can hand one
  finished stream to the Orchestrator while its other streams are still being built (if it cannot, that lead's streams
  land together once the last is ready), and how reports of reports count toward the limit of sixteen.
