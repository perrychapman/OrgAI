# To-dos

To-do lists the user keeps in the app: one per stored project (engagement or code project) and one for Chat. The
assistant adds an item when the user asks, for example "mark that for later". The user reads the list, edits it, and
starts a session from an item. Spec and behaviour rules: `docs/design/todos.md`. Each fact below says how it was
checked. "Unverified" means no test or run confirmed it.

History: the page was rebuilt by P6 (`docs/design/app-design-system/impl/P6.md`): a context sentence ("2 open · 3 done this week · 2 suggested by the team"), an ask box (Enter adds one free to-do, Ctrl+Enter or Break it down drafts through `drafts.todos` and may cost money, said before the press), cards Drafted for you / Open / Done / Suggested by the team / Ask in a conversation. The old head, flat list and "Done (N)" disclosure (`todo-done-toggle`) are gone. A draft lives in `store/todosStore.ts` per scope; one draft per scope in flight; a refusal shows main's sentence and adds nothing. Checked: e2e `todos`, `todos-edge`, unit `todoBoard.test.ts`, `todosStore.test.ts`. Open: which rows get "Open conversation" versus "Start session" is an owner question; dismissing a suggestion has no Undo (walk M7); live models choosing `propose` over `add` is unverified.

## Contract

- `src/shared/types.ts` section "To-dos" (end of file) and `src/shared/todos.ts` (pure helpers). Unit-tested in
  `src/shared/todos.test.ts`.
- Channels and scopes:
  - `todos:list` is read.
  - `todos:save`, `todos:remove` and `todos:clearDone` are configure.
  - `todos:linkRun` is operate.
  - `todos:changed` is a desktop-only push through `DesktopHooks.todosChanged` (`index.ts`, every window, never on the
    bus or a socket). The event carries the scope and ids only, never item text.
  - Checked by `registry.test.ts`, `jsonRoundTrip.test.ts` (including `detail: null` over the wire), `params.test.ts`,
    `events.test.ts` and `secretChannels.test.ts`.
- Surfaces: `todos:list` answers on every surface. The writes and `linkRun` are wired for the desktop surface only for
  now, and every other surface gets `scope_denied` before the input is read (`dispatcher.ts`). To-dos are not
  desktop-only by design; the CLI has no to-do surface yet. Checked by reading the code; no dispatcher test drives a
  socket refusal.

## Main (`src/main/todos/`)

- `store.ts` `TodoStore`:
  - Stores `<data>/todos.json` as `{ version: 1, lists }`, keyed by `todoScopeKey`.
  - Writes are durable and atomic, and the good file is copied to `.bak` first.
  - An unreadable file (bad JSON, wrong shape, version other than 1, too big) is never overwritten. The store goes
    read-only and shows the `.bak` when that parses.
  - Junk items are dropped field by field on read and on write, including hidden characters in text and an item filed
    under the wrong list.
  - Checked by `store.test.ts`. The write path is listed in `writePathInventory.allowlist.ts`.
- `service.ts` `TodoService`:
  - Rebuilds every input with `cleanTodoScope` / `cleanTodoText`.
  - A project scope must name a stored, non-virtual project.
  - Main owns the id (`todo_` + 16 hex characters), the timestamps, `createdBy` / `editedBy` / `statusBy`, `source` and
    `startedRunIds`; input values for these are ignored.
  - `expectedUpdatedAt` that differs from the stored item is refused. One that is present but not a number is refused
    too.
  - `updatedAt` always increases. `linkRun` leaves it unchanged.
  - Caps: `TODOS_MAX_PER_SCOPE` items per list and `TODO_STARTED_RUNS_MAX` linked runs per item.
  - `linkRun` checks that the run exists and belongs to the item's list (bootstrap `runScope`: Chat runs belong to the
    Chat list, work runs to their project), then records the id only.
  - Agents:
    - Never remove items.
    - Never change the title or detail of an item the user created or edited ("Only the user can change that item;
      add a new one instead.").
    - May complete or reopen any item in their own list.
    - Get at most `TODO_RUN_WRITES_MAX` writes per run.
    - Adding an open item with the same title (case-insensitive) returns the existing item and writes nothing.
  - Every write pushes `todos:changed`.
  - Checked by `service.test.ts`.
- Project deletion: `projects:remove` (dispatcher) calls `TodoService.removeScope`, so the list goes with the project. A
  failure is logged and the orphan list cannot be reached. Checked by reading the code only; no test drives it.
- Wiring (`host/bootstrap.ts`): `TodoService` is built on every host. The agent side (`RunManagerOptions.todos`) is wired
  on the desktop host only, like the schedule tools. Checked by `harnessToolsTodos.test.ts` ("absent without the
  option").

## Runtime

- `todo_list` (`harnessTools.ts`, "To-dos" block):
  - One tool with `action: 'list' | 'add' | 'complete' | 'reopen' | 'update'` and optional `id`, `title` and `detail`.
    It takes no scope.
  - Offered only where RunManager bound `ctx.todos`, and only to the root (audience `root`; a bridged child's root
    loses it).
  - Non-blocking, no card.
  - `list` returns at most `TODO_TOOL_LIST_MAX` items between `<<<` / `>>>` fences, with every field passed through
    `datum()` (look-alike angle brackets, one line). A detail longer than 400 characters ends with a marker telling the
    model not to update the detail from the list.
  - Refusals read "REFUSED: <sentence>".
  - Checked by `harnessToolsTodos.test.ts`.
- `RunManager.bindTodos`:
  - Chat runs get the Chat list. Work runs (team or single) of a stored project get that project's list.
  - Setup-like runs, virtual-project runs and trust-restricted build sessions get no list. A build workspace is only
    allowed on MCP-assistant runs, which are setup-like.
  - The caller (run id, agent id, role name) is filled from the run.
  - Scheduled runs (`summary.scheduleId`) get no list. Checked by "gives a scheduled run no list".
  - Each changed item writes one harness transcript row on the root: `Added "<title>" to your to-dos`, `Completed
    "<title>"`, `Reopened "<title>"`, `Updated "<title>"`. No id. The tool result the model reads keeps the id only for
    an add; the user can still see that tool result row in the transcript (renderer), so a user sees for one add: the
    tool row, this harness row, the tool result and the assistant's sentence unless the renderer folds them.
  - `todoLine` replaces `|` with `¦` in each field so item text cannot fake columns. Checked by "cannot fake columns".
  - `activity.ts` gives `todo_list` activity lines that never show an id ("Adding "<title>" to your to-dos…"). Checked by
    `activity.test.ts`.
  - The catalog entry (`harnessToolCatalog`) adds "Desktop app, stored projects and Chat only." to the description for
    the reference service only; the model-facing definition is unchanged.
  - Checked by `harnessToolsTodos.test.ts`, using a real `TodoService`.
- `todoStartPrompt` (`src/shared/todos.ts`): agent-written or agent-edited detail is fenced as notes (see the design
  doc). Checked by `src/shared/todos.test.ts` including a detail that tries to close the fence.
- Spend: the tool definition adds about 531 to 559 characters to every root request on work, single and Chat runs.
  Budgets are raised and the tool is capped at 600 characters in `toolDefinitionSize.test.ts`.
- Prompt: `todosText()` (`prompts.ts`) is shown on the root when `flags.todos` is set, never on reports, setup-like
  runs or bridged children. Checked by `prompts.test.ts`.
- Adapters: Claude (`buildAgents`), Codex (`instructionsFor`) and the mock pass `todos: true` when `ctx.todos` is set
  and the run is not a bridged child; `prompts.ts` shows it only on the root. Checked by `claudeTodos.test.ts` (real
  `buildAgents`: root yes, reports no, none without `ctx.todos`, none for a bridged child) and a `codex.test.ts` case
  (fake app-server: root thread yes, report thread no, none without `ctx.todos`). The paragraph is not in
  `scripts/measure-prompt-size.mjs` output (a bare default run has no `ctx.todos`); no prompt budget test existed to change.
- Mock marker `[mock:todo]` (`todoMarkerSteps`, Chat and work runs, default script): the root calls the bound `todo_list`
  `add` (title "Follow up with Acme about the export format", detail about CSV as well as XLSX) and says "Added to your
  to-do list.". "Already on the list (open)" counts as added; a `REFUSED:` or "To-dos are not available" answer is said
  back as the tool's first line; without `ctx.todos` it says "To-dos are not available in this run.". Checked by
  `mockTodo.test.ts` with a fake `todos` context (tool call input, duplicate, refusal, none).

## App redesign F5 A5 to A7: break-down, origin, team suggestions (2026-12-11, issue #83)

Record for the renderer streams (P6): `docs/design/app-design-system/impl/F5-A3-A7.md`. Unit tests with fake adapters and
the mock adapter; no renderer, no e2e of these channels, no live provider.

- `todo_list` now has `action: 'list' | 'add' | 'propose' | 'complete' | 'reopen' | 'update'` (the Runtime list above is
  the older five). `add` writes to the list and stays for when the user asks; `propose` (title, detail) only stores a
  `TodoSuggestion` for the user to accept or dismiss. `todosText()` tells the root to propose, never add, a follow-up the
  user did not ask for. Both rules are prompt-only: nothing stops a model from calling `add` unasked, bounded as before by
  `TODO_RUN_WRITES_MAX` (30 writes per run, a propose counts). The definition stays at or under 600 characters
  (`toolDefinitionSize.test.ts`); the earlier lead measured 551, not re-measured here. Checked by
  `harnessToolsTodos.test.ts`, `prompts.test.ts`, `activity.test.ts`.
- A propose writes one harness row on the root, `Suggested "<title>" for your to-dos`, title only. Duplicates (an open item
  or a waiting suggestion with the same title, case-insensitive) write nothing and answer "Already ...". The 21st waiting
  suggestion of a list is refused. Checked by `runManager.todoPropose.test.ts`, `serviceF5.test.ts`.
- Suggestions live in `todos.json` `suggestions` by scope key: the store sanitizer cleans the text like a to-do, requires a
  `tsg_` id, a scope matching its key, a time and a source, and keeps the newest 20 per list; `removeScope` drops them with
  the list. Same single-writer store as the lists (desktop host only; no cross-process lock, as before). Checked by
  `store.test.ts`, `serviceF5.test.ts`.
- `todos:acceptSuggestion` writes the item and drops the suggestion in one store write; the list cap applies (a full list
  refuses and keeps the suggestion). The item is `origin: 'team-suggestion'`, `createdBy: 'agent'` (so `todoStartPrompt`
  fences its detail as notes), `editedBy: 'user'` and `statusBy: 'user'`, so no later run can rewrite text the user approved
  (review L4; `agentUpdate` refuses). `source` is the suggestion's. Checked by `serviceF5.test.ts`.
- `TodoItem.origin` is written by main on create and never read from input; items stored before it read `createdBy`
  (`todoOriginOf`). The store keeps only the four known values. Checked by `serviceF5.test.ts`, `store.test.ts`,
  `shared/todos.test.ts`.
- `drafts:todos` (`TodoService.breakDown`): the goal (1..2000 characters) and at most 50 open titles go to the model fenced
  per line; the answer (at most 100 000 characters, review nit) must be `{ "items": [{ "title", "why" }] }`; titles are
  cleaned by `cleanTodoText`, why is one cleaned line of at most 200; open-item and repeated titles are dropped, at most 8
  kept, each drop noted. Every item gets a `tdr_` draft id (in memory, 24 h, at most 200 kept). Checked by
  `breakDown.test.ts`, `serviceF5.test.ts`.
- `todos.save({ fromDraft })` marks the new item `assistant-draft` (createdBy 'user') only for an id main issued for that
  list, unspent and unexpired; the id is spent only once the item is stored, so a refused save can be retried with it (review
  L3); anything else is an ordinary user item, never an error. Checked by `serviceF5.test.ts`.
- The break-down's spend and caps are the schedule draft's (`docs/agent-notes/schedules.md` "App redesign F5 A3 and A4"):
  a Chat list drafts on Chat's connection with no caps.
- Mock: `[mock:todo-propose]` (Chat and work runs) calls `propose` and says "Suggested for your to-dos."; complete() markers
  `[mock:todo-breakdown]` (default, three items), `-odd` (12 messy items), `-junk` (not JSON), `-fail` (throws). Checked by
  `mockTodo.test.ts`, `mockDrafts.test.ts`.

## Open and unverified

- F5 A5 to A7: not driven by e2e or in the app (no renderer yet); whether live models use `propose` rather than `add` is
  unverified; draft ids are lost on restart (an accepted item is then an ordinary user item).
- Live Claude and Codex behaviour with the paragraph (whether the model follows it) is unverified.
- The per-run write count is held in memory: it resets after an app restart and is never pruned (small).
- A Chat run promoted to a project cannot be live (promotion refuses a live chain), so a live session never writes the
  wrong list. Checked by reading `quick/quickRuns.ts` `promote`.
- Not driven: the renderer, e2e, live Claude / Codex behaviour (whether models follow the "only when asked" rule), and
  macOS.
