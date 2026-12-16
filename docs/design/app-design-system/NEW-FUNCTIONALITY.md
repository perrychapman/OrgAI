# New functionality: what the design adds that the app cannot do today

Part of the build package; start at [README.md](README.md). The design is mostly a new arrangement of things the app
already does. This file lists everything that is **new behaviour**, sorted by how much it needs:

- **Part A** needs shared types, IPC, the preload or main-process work. It is built by the **F5 Contracts** stream
  ([BUILD-PLAN.md](BUILD-PLAN.md)), one item at a time, because it touches the hot files.
- **Part B** is drawn on a board but has no data behind it today. Each item has a renderer-only version to build now
  and a fuller version that waits for the owner.
- **Part C** is new behaviour that needs renderer work only. The page stream builds it.

Every item was found by reading the code at commit `7d48c13e`. Nothing here was run. The page spec named in each row
holds the detail and the `path:line` evidence.

Rules that apply to every item: shared types live in `src/shared/types.ts` and must be structured-clone safe; a new
desktop-only channel is added to the type, to `DESKTOP_CHANNEL_MUTATES` in `src/main/ipc.ts` and to the register call
together; an action that spends asks or opens New run and has a key-repeat guard; unknown cost is never shown as zero;
a change that can raise spend needs the Reviewer; every new model call gets a mock marker so e2e stays free of tokens.

## Part A. Needs more than the renderer (stream F5)

| Id | What the user gets | What is missing today | Work | Used by | Reviewer |
| --- | --- | --- | --- | --- | --- |
| A1 | Model, Permissions and Effort can be chosen in the Chat box and the helper boxes **before the first message** | `QuickRunInput` (`src/shared/types.ts:3483`), `McpAssistInput` and `SkillAssistInput` have no model, effort or permission fields. `StartRunInput` has them (`:4818-4832`). | Add the fields; carry them through the desktop `runs:startQuick` handler, the helper start calls, `RunSummary` and continuation | P4 ([Chat](pages/Chat.md), [Helpers](pages/Helpers.md)) | Yes: can raise spend |
| A2 | Effort can be changed on a live run from the message box | No `runs.setEffort`. Effort is read-only after start and exists for work runs only. | New desktop-only channel, main handling at a safe boundary, same rules as the live model switch. Until it lands the Effort selector is a read-only chip. | P12 ([Live](pages/Live.md)), P4 | Yes |
| A3 | "Draft schedule": the assistant turns a sentence into a schedule draft the user accepts | The conversation tools `list_schedules` and `propose_schedule` and the proposal card exist. There is no one-shot call that returns a draft without saving. | New desktop-only channel returning a `ScheduleSaveInput`; spend caps; mock marker beside `[mock:schedule]` | P5 ([Schedules](pages/Schedules.md)) | Yes: it spends |
| A4 | A schedule can **use** skills and connectors from the library | `Schedule` and `ScheduleSaveInput` (`src/shared/types.ts:9866`, `:9936`) hold no skill or connector ids. A run takes no run-level skills or MCP servers. | New field, store and validation; apply it when the schedule fires, for ask and team runs. A schedule never gains a tool its project forbids. | P5 | Yes |
| A5 | "Break it down": the assistant turns a goal into several to-dos to accept | No one-shot call. | New desktop-only channel; mock marker beside `[mock:todo]` | P6 ([Todos](pages/Todos.md)) | Yes: it spends |
| A6 | Every to-do names who added it, including "Drafted by the assistant" | `TodoItem.createdBy` is `'user' \| 'agent'` and main owns it. | A new main-owned origin value | P6 | No |
| A7 | Team suggestions: a to-do an agent proposes waits for the user to accept or dismiss | The `todo_list` tool's `add` writes straight to the list. There is no proposal state. | Stored suggestions, a propose action, accept and dismiss channels, and a decision on what `add` does afterwards. The tool definition is capped at 600 characters (`toolDefinitionSize.test.ts`). | P6 | Yes |
| A8 | Project settings have six panes, including Models and Runs | Pane and section ids live in `src/shared/view/atlas.ts`; self-help and `open_in_app` read them. | Add pane ids `models` and `runs`, move the `connection` and `teamAssistant` sections, map the old ids, update the atlas tests | P15 ([ProjectSettings](pages/ProjectSettings.md)), F8 | No |
| A9 | An agent's card shows an icon for the kind of thing it is doing | `AgentInstance` carries an activity string, not a kind. | Add `activityKind`, filled in `src/main/runtime/activity.ts`; move the kind map to `src/shared/view` | P12 | No |
| A10 | The run's Usage tab shows spend every 30 seconds, sparklines and "on pace for" | A run stores totals, not a series. | RunManager keeps samples; a bounded series on the run's usage | P12 ([RunTabs](pages/RunTabs.md)) | No |
| A11 | The run's Plan tab shows how long each step took | `PlanStep` has no times. | Start and end times on a step, written where the plan is updated | P12 | No |
| A12 | The run's Files tab lists files changed in the repository with line counts | `worktree.changedFiles` has names only. | Counts per file from the existing diff, as a typed result | P12 | No |
| A13 | A PDF a run makes opens in the app, page by page, and can be marked up | The app has no PDF reader. `pdf` is not a preview kind (`src/shared/types.ts:8999`), main refuses to read one (`src/main/outputs/sniff.ts:19`) and notes are refused for it (`src/main/outputs/service.ts:1077`). | A `pdf` preview that hands the file's bytes to the renderer within a size cap; a PDF reader bundled with the app that draws pages to canvas with script evaluation off; `pdf` joins the preview kinds; notes on a PDF take the region and ink anchors with a page number. The content security policy is not changed. | P8, P16 ([FileSheet](pages/FileSheet.md)) | Yes: a new dependency, and it renders an untrusted file |
| A14 | A Word file shows as its own pages: page size, margins, header and footer, "Page n of N", the file's own fonts and colours | The `document` preview is blocks made from the converter's HTML (`src/shared/types.ts:9418`): no page setup, no header or footer, no colour or size on a run. | Read the section properties and the header and footer parts from the file (`jszip` is already a dependency) and add them to the `document` preview; runs gain optional `color`, `sizePt` and `font`, as `SlideRun` has. Colours as `#rrggbb` only, fonts as a hint. | P8, P16 ([FileSheet](pages/FileSheet.md)) | No |

Order inside F5: A8 first (small, unblocks F8 and P15), then A1 and A2 together (the message box needs them), then A3
to A7, then A9 to A12. Each lands with unit tests on fake adapters, as the repo's runtime tests do. A13 and A14 were
added on 2026-12-12 for the file sheet. They come last, each with fixture files beside the other preview fixtures.

## Part B. Drawn, but no data behind it yet

Build the "Now" column. The "Later" column waits for the owner ([OPEN-QUESTIONS.md](OPEN-QUESTIONS.md)).

| Id | On the board | Now (renderer only) | Later (needs types or main) | Page |
| --- | --- | --- | --- | --- |
| B1 | Usage hero: "24% of your $300 monthly limit" | The sum of the projects' monthly caps, or spend against the projection when no project has a cap | An app-wide monthly limit setting | [Usage](pages/Usage.md) |
| B2 | Usage: Today drawn by the hour | Fold `overview.runs[].startedAt` into hours in the renderer; a run counts in the hour it started | An hour bucket in `runs.usageOverview` | [Usage](pages/Usage.md) |
| B3 | Efficiency lanes: who worked when | A labelled picture drawn from the run's medians | Per-report time spans on the run | [Usage](pages/Usage.md), [Charts](pages/Charts.md) |
| B4 | Project home Health tile: "Tests ran 12 min ago" | The outcomes of the last 10 runs | A stored last test result and time | [Project](pages/Project.md) |
| B5 | Files list: one fact per row (slides, rows, pixels, lines) | Show the fact once the file's preview has loaded | The fact stored with the file | [Files](pages/Files.md) |
| B6 | Knowledge: "Used in N runs" | The run the item came from, or nothing. Never "0". | A use count per item | [Knowledge](pages/Knowledge.md) |
| B7 | Needs you: the Answered filter | Answered in this session, from the `*.resolved` events the store already receives | Answered messages kept across a restart | [Inbox](pages/Inbox.md) |
| B8 | Needs you: a suggested answer on a question | The first option is the primary button | A flag on `UserQuestion`, the harness tool and the prompt | [Inbox](pages/Inbox.md) |
| B9 | Needs you: Undo after an answer | Only "remove the saved rule" after Always allow, which exists | Nothing else can be undone | [Inbox](pages/Inbox.md) |
| B10 | Provider tile: "$12.40 today" | Leave the figure out | Spend per connection per day | [Providers](pages/Providers.md) |
| B11 | Proxy test: three steps ticking | A timed sequence over the one existing test call | Per-step events from main | [Providers](pages/Providers.md) |
| B12 | AI providers Costs card: "Ask before using a more capable model" for the whole app | Leave the switch out; the setting stays per project | An app-level default | [Providers](pages/Providers.md) |
| B13 | Appearance: Motion "On", Spacing "Roomy" | The values the settings have today | New values in the settings types | [Settings](pages/Settings.md) |
| B14 | About: "Download updates in the background" | Today's check-only setting and copy | Background download and install on quit | [Settings](pages/Settings.md) |
| B15 | Role panel: Read / Read and change per connection; folder access | A label and a tag, not controls | Per-role connection access; a folder access field | [TeamRole](pages/TeamRole.md) |
| B16 | Chat: follow-up chips under a reply; message count per recent chat | Leave both out | A source for suggestions; a count on `RunSummary` | [Chat](pages/Chat.md) |
| B17 | Team assistant: "likely under $0.10" | Leave it out. No code estimates this cost. | An estimate | [TeamAssistant](pages/TeamAssistant.md) |
| B18 | Run view: "waiting on you" time in the lanes | Leave the hatch for "returned nothing", as the chart rules say | Decision timing recorded on the run | [RunTabs](pages/RunTabs.md) |
| B19 | Sidebar order shared between windows and the CLI | `localStorage` key `orgai.sidebarOrder`, per window profile | A main-owned order on the project list | [Shell](pages/Shell.md) |
| B20 | Templates: Edit | Duplicate and remove, as today | A template editor | [Settings](pages/Settings.md) |

Five project settings are stored today but have no control anywhere: `branchNamePattern`, `schedulesNearPlanLimit`,
`teamReview.everyRuns`, `teamReview.tokenBudget`, `skillEvaluation`. The boards draw some of them. They are not built
until the owner decides ([pages/ProjectSettings.md](pages/ProjectSettings.md) section 3.7).

## Part C. New behaviour, renderer only

| Stream | New behaviour | Spec |
| --- | --- | --- |
| F6 Shell | **Back and forward** for the whole app: a 50-entry history of places with a cursor, Alt+Left and Alt+Right, mouse buttons 3 and 4, in memory only. The app has no navigation history today. | [Shell](pages/Shell.md) |
| F6 Shell | The sidebar's two groups, Code projects and Engagements, with **drag to reorder** inside a group (pointer drag, Alt+Up and Alt+Down, Escape cancels). Nothing stores an order today. | [Shell](pages/Shell.md) |
| F6 Shell | The + beside a group opens New project on that kind. Sessions listed under their project. | [Shell](pages/Shell.md) |
| F7 Message box | One message box in three forms (page, banner, compact) with selectors that apply on choice. No second focus ring. | [Chat](pages/Chat.md), [NewRun](pages/NewRun.md), [Live](pages/Live.md) |
| F8 Settings frame | The "Saved" note from the store's save status; search inside project settings | [Settings](pages/Settings.md), [ProjectSettings](pages/ProjectSettings.md) |
| P16 File sheet | The **file card** in the conversation where an agent made a file, and the same card as a **peek** on the canvas when the file does not open; a tab strip for the run's files; Larger in place; the canvas making room; mark-up as a mode. | [FileSheet](pages/FileSheet.md) |
| P8 Files | The bar for each kind of file in two forms, full and compact; a Word page on white paper in both themes. | [FileSheet](pages/FileSheet.md), [Files](pages/Files.md) |
| P1 | **Start run** on a project home starts at once with the project's defaults; **Configure run** opens New run. The guards are in [pages/Project.md](pages/Project.md) section 5.1. Reviewer required. | [Project](pages/Project.md), [Engagement](pages/Engagement.md) |
| P1 | A Needs you card on a code project home, with in-place Allow once and Deny; every running run listed | [Project](pages/Project.md) |
| P2 | Period filter Today / Week / Month / Last month; change lines on every tile; chart options in one popover; Export as one menu | [Usage](pages/Usage.md), [Trends](pages/Trends.md) |
| F3 | A tooltip on every chart, with keyboard focus on the activity grid; a table view for every chart | [Charts](pages/Charts.md) |
| P3 | The page becomes a message client: list, open message, answer in place; a Show filter and search | [Inbox](pages/Inbox.md) |
| P4 | Chat as one screen: greeting and recent chats, the conversation opens in place, To-dos as a top bar button, "All chats" in History | [Chat](pages/Chat.md) |
| P5 | The draft card with changeable parts; the library pop-up; Undo after creating | [Schedules](pages/Schedules.md) |
| P7 | Day groups in one card; the detail card | [History](pages/History.md) |
| P8 | A toolbar per file type: Outline, text size, Find, table and raw views for CSV, a tree for JSON, image backgrounds, slide and grid for decks, Present | [Files](pages/Files.md) |
| P9 | Hover cards on graph nodes; "Show in graph"; "Linked to" rows that say Recorded or Inferred | [Knowledge](pages/Knowledge.md) |
| P10 | One Suggestions pop-up for the two Team assistant checks, quick check first; the role panel in four tabs; Remove in the ⋯ menu | [Team](pages/Team.md), [TeamRole](pages/TeamRole.md), [TeamAssistant](pages/TeamAssistant.md) |
| P11 | The selector banner on New run, with Reset and spending limit presets | [NewRun](pages/NewRun.md) |
| P12 | Agents hidden until started, lines that draw to them, finished reports folding at three or more, a layout for many agents, a zoom figure, the view no longer re-fitting after the user moves it, one stream of all agents with decisions in it, the panel 360 to 720 px wide | [Live](pages/Live.md) |
| P12 | Filters on the Agents and Logs tabs; "Recorded by this run" on the Knowledge tab | [RunTabs](pages/RunTabs.md) |
| P14 | A pop-up per provider; plan limits in the Claude pop-up from the store's existing usage | [Providers](pages/Providers.md) |
| P15 | Six panes; the monthly meter; switches that are always shown instead of appearing once changed | [ProjectSettings](pages/ProjectSettings.md) |
