# To-dos (`Todos`)

> The To-dos tab of a project (and of Chat): add a to-do by typing, have the assistant break a goal into several, take a suggestion from the team, then work the list through Open and Done.

| | |
| --- | --- |
| Screens | `../screens/Todos.dark.jpg`, `../screens/Todos.light.jpg` (one state) |
| Reference markup | `../reference/Todos.html` |
| Generator | `../source/p-pages.mjs:153-183` (`const TODOS`), registered at `:262`; helpers `check`, `row`, `card`, `list` from `../source/site.mjs` |
| Replaces | `src/renderer/src/views/TodosView.tsx:1-444`, `src/renderer/src/components/todos/TodoRow.tsx`, `TodoEditForm.tsx` (kept as the row's editor), `src/renderer/src/styles/todos.css` |
| Build stream | P6 To-dos, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![To-dos, dark](../screens/Todos.dark.jpg)

## 1. What it replaces

This page replaces the current To-dos view. Do not keep the old layout, classes or components beside it.

Today (`TodosView.tsx`): a `todos-head` with the h2 "To-dos", the line "For this project" / "For Chat" and two count badges "N open" and "N done" (`:326-340`); a single-line add form "Add a to-do" with an "Add" button (`:356-390`); one flat open list (`todo-list-open`); then a collapsed "Done (N)" disclosure with "Clear done" beside it (`todo-done-toggle`, collapsed by default); rows are a checkbox, title, optional "Saved context" / "Details" disclosure, a quiet "Added by <role>" line only for agent-made items, source and run links, a "Start session" button, and Edit and Delete icon buttons (`TodoRow.tsx:66-155`). A project mounts it as the To-dos tab (`App.tsx:321-322`, tab id `todos`, test id `tab-todos`, count `todos-tab-count`); Chat mounts the same view for its own list.

Replaced by the board: the heading, scope line and count badges go (the top bar names the project and the tab; the context row carries the counts); the add form becomes the ask box; the flat list becomes three cards (Drafted for you, Open, Done) in a 8-column main column; a 4-column right column holds "Suggested by the team" and "Ask in a conversation". Deleted when the last use goes: `.todos-*`, `.todo-*` classes and `styles/todos.css`, `TodoRow`'s own layout.

Kept as they are: the store (`store/todosStore.ts`: `byScope`, `errorByScope`, `loadingByScope`, `load`, `put`, `drop`), IPC (`window.orgai.todos.list / save / remove / clearDone / linkRun`, push `onTodosChanged`), view-model `@shared/view/todos` (`todoListView`, `TODO_EMPTY_TEXT`, `TODO_UNAVAILABLE_TEXT`), the rules in `@shared/todos` (`cleanTodoText`, `todoStartPrompt`), `lib/todoStart.ts` (`startSessionFromTodo`: fills the New run or New chat box, never sends, link written after the run exists), the focus management after add, tick, delete and clear (`TodosView.tsx:102-115`), the live region, the confirm dialogs (Delete, Clear done, Replace your unsent message), and the test ids in section 9.

## 2. Layout

A project page: top bar `.og-top` with Back / Forward, project name, kind chip, tabs (Home, Live, History, Files, To-dos with count, Team, Settings) and the "Needs you · N" chip. The top bar belongs to the shell spec; the To-dos tab is the active one. Page `.og-page` (the To-dos page is a single-column-ish page: SPEC 2 lists To-dos among the `is-narrow` pages, but the board draws a 12-column grid with the 4-column suggestions column, so build the board). Regions:

1. Context row `.og-ctx`: sentence left, "Clear done" ghost right.
2. Grid `.og-g`:
   - `c8` stack (`.og-stack`, gap 16): ask box `.og-composer`; "Drafted for you" card (only while a draft exists); "Open" card; "Done" card.
   - `c4` stack (gap 16): "Suggested by the team" card; "Ask in a conversation" card.

Below 1100 px `c8` and `c4` become 12 and stack, the right column under the main column. Below 760 px one column, controls 44 px. The page scrolls as one.

## 3. Elements

### Context row

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Sentence | `.og-sum` | "**2 open** · 3 done this week · 2 suggested by the team". Open = `view.openCount`; done this week = done items whose `doneAt` is inside the last 7 days; suggestions = the team-suggestion list length. | Zero parts are dropped ("No to-dos yet" when the list is empty). | Text only. |
| Clear done | `.og-btn.is-ghost` | "Clear done" | Inert when no item is done, or when not writable. | Existing flow: confirm "Clear done to-dos?" then `todos.clearDone(scope)` (`TodosView.tsx:263-285`). Today the button is inside the Done section header. |

### Ask box (`.og-composer`)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Field | `textarea`, `aria-label="To-do or goal"`, 2 rows | Placeholder "Add a to-do, or describe a goal and let the assistant break it down". | Empty, filled, invalid (add error below), disabled when the list is unavailable and not loaded. | Replaces `input[data-testid=todo-add-input]`. |
| Hint | `.og-hint` | "Nothing is added until you accept the draft." | The add error (`todo-add-error`, `.field-error`) replaces it while an error shows. | |
| Add as one to-do | `.og-btn` | "Add as one to-do" | Inert while adding or unwritable. | Saves the text as one title through `todos.save({ scope, title })`. Free. |
| Break it down | `.og-btn.is-primary` + sparkle icon | "Break it down" | Disabled while the box is empty or a draft is running. | Asks the assistant for a draft (section 5). Spends tokens. |

### "Drafted for you" card (only while a draft exists)

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| Title row | `.og-card-h`, `.og-count`, mono right | "Drafted for you", count of drafted items, "by the assistant · $0.01" (real cost; "Not priced" when unknown). | |
| Draft row ×N | `.og-row` with `.og-check` | Ticked checkbox, title (600), one line of why (`.og-row-meta`), ghost small "Edit". | The tick means "include in Add"; unticked rows are left out. Edit opens the same inline editor as a stored row (title and details). |
| Foot | `.og-card-f.og-line` | "Add N to-dos" (primary, N = ticked), "Draft again", "Discard" (ghost). | Add writes each ticked item with `todos.save`; nothing is written before. Discard drops the draft. Draft again spends again. |

Drafted rows arrive together, staggered 30 ms, at most six animated.

### "Open" card

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| Title row | `.og-card-h`, `.og-count` | "Open", count. | |
| Row | `.og-row` + `.og-check` (empty) | Title; meta "who added it · state", for example "You · conversation open", "Orchestrator · from R16". | Tick marks it done (`todos.save({ id, status: 'done', expectedUpdatedAt })`). |
| Right button | `.og-btn.is-sm` | "Open conversation" when a conversation exists for the item (a started run or its source run still exists), else "Start session". | "Open conversation" focuses that run (`focusRun`). "Start session" calls `startSessionFromTodo` (fills the New run box; never sends). |

### "Done" card

Title "Done", count. Rows with a ticked checkbox, title, meta "who · finished yesterday" (from `doneAt`; a relative day). The card is always shown when any item is done (the old collapsed disclosure goes). Unticking reopens (`status: 'open'`).

### Right column

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| "Suggested by the team" card | `.og-card`, `.og-count` | Rows: title (one line, ellipsis), meta "Reviewer · R15 · 2 min ago" (agent role, run tag, age), buttons "Add" (secondary small) and "Dismiss" (ghost small). | Add saves it as an open to-do and removes the suggestion; Dismiss removes the suggestion. Nothing is written to the list before Add. |
| "Ask in a conversation" card | `.og-card`, `.og-p`, small button | "Say “add that to my to-dos” in Chat or in a run and it lands here, marked with who added it." and "Open Chat". | "Open Chat" calls `openAssistant('quick', { fresh: true })` as the Schedules empty state does. |

### Who added it (every row)

The meta line starts with who added the item:

| Source | Text |
| --- | --- |
| The user typed it | "You" |
| An agent added it during a run | "<Role> · from <run tag>" (for example "Orchestrator · from R16"), from `createdBy: 'agent'` and `source.roleName`, `source.runId` |
| The assistant drafted it and the user accepted | "Drafted by the assistant" |
| An agent with no role name | "Assistant" (today's "Added by assistant" wording stays in the aria label) |

Today only agent items show "Added by <role>" (`@shared/view/todos.ts:57`); the user's own show nothing. The "Drafted by the assistant" case is not representable today (section 5).

## 4. Interactions

| Interaction | What it does | Status |
| --- | --- | --- |
| Enter in the box | Adds as one to-do (today Enter in the input submits). Shift+Enter is a newline; the title collapses whitespace to one line (`cleanTodoText`, `src/shared/todos.ts:33`). | Changed (field type). Behaviour exists (`TodosView.tsx:169-193`). |
| Add as one to-do | `todos.save({ scope, title })`; clears the box; says "Added “<title>”." in the live region; a refusal shows `todo-add-error` and keeps the text. | Exists. |
| Break it down (button, Ctrl+Enter) | Runs the draft call; shows the "Drafted for you" card. Key-repeat guard on Ctrl+Enter (CLAUDE.md "UI overhaul renderer"); refuses with a visible reason when a spending cap is spent. | **New.** |
| Tick a drafted row | Includes or excludes it from Add. Updates "Add N to-dos". Instant. | **New.** |
| Edit a drafted row | Inline editor, Save / Cancel. | Changed (editor exists, `TodoEditForm.tsx`). |
| Add N to-dos | Saves the ticked drafts one by one; each lands in Open, the draft card leaves (`motion-exit`, `motion-collapse`). A partial failure keeps the failed ones in the card with the error. | **New.** |
| Draft again / Discard | New draft (spends) / drop the draft. | **New.** |
| Tick an Open row | Moves it to Done (`motion-exit` then it rises into Done); both counts change. Focus goes to the next open row, else the previous, else the box (`TodosView.tsx:199-205`). | Exists (`:195-218`). |
| Untick a Done row | Reopens it; focus stays on its checkbox. | Exists (`:195-218`). |
| Start session | `startSessionFromTodo(item, confirm)`: asks "Replace your unsent message?" only when an unsent draft would be lost; puts "To-do: <title>" in the New run or New chat box; never sends; the item's status is unchanged. The run the user then starts is linked with `todos.linkRun` (`lib/todoStart.ts`). **Spends only when the user later presses Start**, and that start has its own guards; this button does not spend. | Exists (`:287-299`). |
| Open conversation | Focuses the run (`useAppStore.focusRun(projectId, runId)`). | Exists (`TodosView.tsx:314`, `TodoRow.tsx:104-125`). |
| Edit (existing rows) | Inline `TodoEditForm` (title, details, Save, Cancel). The board draws no Edit on stored rows: keep a ghost icon button (`todo-edit`) in the row's right cluster. | Exists, placement **not designed**. |
| Delete (existing rows) | Confirm "Delete this to-do?" then `todos.remove`. Keep `todo-delete` as an icon button in the right cluster. | Exists, placement **not designed**. |
| Details / Saved context | Disclosure under the title (`todo-detail-toggle`, `todo-detail`); agent-written detail stays labelled "Saved context" and is plain text. Keep. | Exists (`TodoRow.tsx:86-100`). |
| Suggestion Add / Dismiss | See section 5. | **New.** |
| Clear done | See context row. | Exists. |
| Open Chat | `openAssistant('quick', { fresh: true })`. | Exists as an action elsewhere (`SchedulesView.tsx:267`); this link is new. |
| Live updates | `todos:changed` reloads the scope; an open edit whose item was removed elsewhere closes with "This to-do was removed elsewhere." | Exists (`:133-141`). |

## 5. New functionality

| Item | What the user gets | What it needs | Rule that applies |
| --- | --- | --- | --- |
| Break it down (draft call) | One sentence becomes several proposed to-dos, each with a one-line reason, accepted together. | **Shared types, IPC and main-process work.** A one-shot completion (new desktop-only channel, or the existing one-shot path `RunManager.completeForProject`) that takes the goal text and the scope and returns up to N `{ title, why }` items without saving. Titles must pass `cleanTodoText` (max `TODO_TITLE_MAX_CHARS` 200); the list cap `TODOS_MAX_PER_SCOPE` 200 applies to the Add. A new channel is added to its type, `DESKTOP_CHANNEL_MUTATES` (`src/main/ipc.ts:150`) and the register call together. The renderer then saves accepted items through the existing `todos:save`. Mock marker needed so e2e stays token-free. | Spends tokens: opens with a visible cost, key-repeat guard, daily and monthly caps (`runtime/spendGuard.ts`) apply, unknown cost is never shown as zero, draft text is untrusted and shown as plain text. Needs the Reviewer (SPEC 6c). |
| "Drafted by the assistant" label | The row says how an item came to exist. | **Shared types and main-process work.** `TodoItem` has `createdBy: 'user' \| 'agent'` and `source` (`types.ts:10461-10484`), both main-owned. An accepted draft is saved by the user from the desktop surface, so main would record `createdBy: 'user'` and the label is lost. Needs a new optional main-owned field (for example `origin: 'assistant-draft'`) set when the save names an accepted draft, or a `TodoSaveInput` flag that main validates. | Main owns `createdBy`, `editedBy`, `source`; input values are ignored (`docs/agent-notes/todos.md`). Keep that: the flag may only mark, never grant. |
| Team suggestions | Follow-ups agents raise during runs, shown with the agent, run and age, accepted or dismissed. | **Shared types, IPC and main-process work.** Today an agent's `todo_list` `add` writes straight to the list (`harnessTools.ts`, `docs/agent-notes/todos.md` "Runtime"); there is no proposal state. Needs a stored suggestion list per scope (or a `status: 'suggested'` on `TodoItem`), a new tool action or tool (`propose` vs `add`), channels to list, accept and dismiss (desktop surface only), cleanup on project delete (`TodoService.removeScope`), and a decision on what `add` does after this: keep it for "add that to my to-dos" (the user asked), use `propose` when the agent raises it unprompted. | A tool-definition change adds characters to every root request (`toolDefinitionSize.test.ts` caps it at 600 chars: `docs/agent-notes/todos.md`). Agents never remove items and never rewrite an item the user wrote (kept). Suggestion text is untrusted plain text. Raises spend (tokens) so the Reviewer. |
| Done this week, who added it, Done card always open | Context counts and the three-card layout. | Renderer only (data `doneAt`, `createdBy`, `source` exist). | None. |
| Clear done in the context row | Same action, new place. | Renderer only. | Confirm stays (permanent deletion). |

Already exists and stays: the conversation route. The `todo_list` tool (`action: list | add | complete | reopen | update`, root agents of Chat and work runs of stored projects, not scheduled runs, 30 writes a run); the mock marker `[mock:todo]` (adds "Follow up with Acme about the export format"); the harness transcript rows `Added "<title>" to your to-dos`; `docs/agent-notes/todos.md`.

Desktop surface only: `todos:save`, `remove`, `clearDone` and `linkRun` are wired for the desktop surface; every other surface gets `scope_denied` (`docs/agent-notes/todos.md` "Surfaces"). `todos:list` answers everywhere. Starting a session from a to-do spends only when the user presses Start on New run; it never sends by itself.

`docs/design/todos.md` and `docs/agent-notes/todos.md` change with this page.

## 6. Copy

| Where | String |
| --- | --- |
| Context | "**2 open** · 3 done this week · 2 suggested by the team"; "Clear done" |
| Ask box | placeholder "Add a to-do, or describe a goal and let the assistant break it down"; hint "Nothing is added until you accept the draft."; "Add as one to-do"; "Break it down" |
| Draft card | "Drafted for you"; "by the assistant · $0.01"; "Edit"; "Add 3 to-dos" (N is the ticked count; "Add 1 to-do" in the singular); "Draft again"; "Discard" |
| Cards | "Open"; "Done"; "Suggested by the team"; "Ask in a conversation" |
| Row buttons | "Open conversation"; "Start session"; "Add"; "Dismiss"; "Open Chat" |
| Meta | "You · conversation open"; "Orchestrator · from R16"; "You · finished yesterday"; "Drafted by the assistant · finished 2 days ago"; "Implementer · finished 4 days ago"; "Reviewer · R15 · 2 min ago" |
| Right card body | "Say “add that to my to-dos” in Chat or in a run and it lands here, marked with who added it." |

Strings the code has that the board does not show and that stay: "Add a to-do" (label), "Nothing open.", "Done (N)" (becomes the Done card title), `TODO_EMPTY_TEXT` "Say 'put that on my to-do list' in a conversation, or add one here." (keep it as the empty state under the ask box, with the board's right-card sentence staying), `TODO_UNAVAILABLE_TEXT` "To-dos are not available in this version.", "Loading to-dos…", "Delete this to-do?", "Clear done to-dos?", "This to-do was removed elsewhere.", "Replace your unsent message?", "Saved context" / "Details", "Edit <title>" / "Delete <title>" / "Start session for <title>" aria labels, `Drafted from your to-do. Nothing is sent until you press <Send>.` on the start page (`TodoDraftNote.tsx`).

Differences from the code: the code says "Added by <role>" only for agent items and shows nothing for the user's; the board says "You". Where the board and code differ in label ("Continue" vs "Continue from here" is on History, not here) the code's label wins. The board's right-card sentence and the code's `TODO_EMPTY_TEXT` use different quote marks: keep the board's.

## 7. Motion

From SPEC 14.4 "To-dos":

| What moves | How | Recipe |
| --- | --- | --- |
| Tab | The body fades in with a 4 px rise. | `motion-view` |
| Drafted items | Arrive together, staggered 30 ms each, at most six. | `motion-enter` with stagger |
| Tick an item | The tick scales in (100 ms), the title strikes through. | checkbox, tick |
| Done | The row fades out of Open and rises into Done; both counts change (a count that rises pings once). | `motion-exit`, `motion-enter`, `motion-ping` |
| Draft card leaves (Add / Discard) | Fades, then collapses by height. | `motion-exit`, `motion-collapse` |
| Suggestion Add or Dismiss | Same exit and collapse. | `motion-exit`, `motion-collapse` |

Reduced motion and Pause motion show end states.

## 8. Accessibility

- Keep the single polite live region (`data-testid="todos-status"`): "Added “…”.", "Marked “…” done.", "Reopened “…”.", "Deleted “…”.", "Removed N done to-dos."; add "Draft ready, N to-dos." and "Added N to-dos.".
- The reference gives the drafted checkboxes `aria-label="Done"`. That is wrong for a draft: label each "Add <title>" (checked = will be added). Stored rows keep the existing label from the row title (`checkLabel`).
- The ask box textarea has `aria-label="To-do or goal"`. Break it down's disabled state needs a reason in an `aria-describedby` ("Type a goal first").
- Focus after add, tick, delete and clear lands as today (`TodosView.tsx:102-115`). After Break it down the focus stays in the box; the draft card does not take focus from the text field (CLAUDE.md "a decision card never takes focus from a text field"). After "Add N to-dos" focus moves to the first added row's checkbox.
- Buttons in a suggestion row need names that include the item: "Add <title>", "Dismiss <title>".
- Row meta (who added it) is text, never colour. Agent-written title and detail are plain text nodes (`showHidden`, no markdown).
- Errors per row (`todo-row-error`) and the add error use `.field-error` and stay adjacent to the control.

## 9. Tests

Driven by `e2e/todos.mjs` (302 lines, mock adapter, in `e2e:free`) and `e2e/todos-edge.mjs` (313 lines: cap, odd text, keyboard, project delete); both mapped in `scripts/e2e-select.mjs:85`. `e2e/home-checks.mjs:150-163,262-263` drives the Home to-do section (`home-todos`, `home-todo-run`, `home-todos-open` opens `todos-view`).

Test ids to keep: `todos-view`, `todos-status`, `todos-loading`, `todos-empty`, `todos-error`, `todos-action-error`, `todos-counts` (becomes the context sentence: keep the id on it), `todo-add-input` (now the textarea), `todo-add` (now "Add as one to-do"), `todo-add-error`, `todo-list-open`, `todo-list-done`, `todo-row` (+ `data-todo-id`, `data-status`), `todo-check`, `todo-title`, `todo-detail-toggle`, `todo-detail`, `todo-source`, `todo-source-link`, `todo-runs`, `todo-run-link`, `todo-start`, `todo-edit`, `todo-edit-save`, `todo-edit-cancel`, `todo-delete`, `todo-delete-confirm`, `todo-clear-done`, `todo-clear-done-confirm`, `todo-done-toggle`, `todo-replace-draft-confirm`, `todo-draft-note`, `todo-row-error`, and the tab's `tab-todos` and `todos-tab-count`.

Changes to selectors and assertions in the same change:

- `todos.mjs:79` and `:133` open and expect `todo-done-toggle` collapsed by default; the Done card is always shown. Drop the toggle (and its id) or keep it as the card's optional fold and update both checks.
- `todos.mjs:73-74,121-127` use `todo-add-input` with `fill` and `press('Enter')`: keep Enter-adds-one so they still pass; the textarea needs the same 200-character refusal text.
- Most checks read `todo-row`; rows are now `.og-row` elements: put `data-testid="todo-row"` on them.
- Add (token-free, mock): Break it down with a mock marker (draft, untick one, Add N, Discard), team suggestions (Add, Dismiss), the "who added it" meta for each source, "done this week" count, Clear done from the context row.

Unit tests: `src/shared/todos.test.ts`, `src/shared/view/todos.test.ts` (add the meta text and done-this-week), `src/main/todos/service.test.ts` and `store.test.ts` (the new field and suggestions), `harnessToolsTodos.test.ts` (propose vs add), `toolDefinitionSize.test.ts` (budget), `mockTodo.test.ts`.

## 10. Done when

- [ ] Layout matches `../screens/Todos.dark.jpg` and `.light.jpg` at 1440 px and 760 px, dark and light.
- [ ] Every element in section 3 is present and every interaction in section 4 works.
- [ ] The old head, count badges, single-line form, flat list and Done disclosure are gone.
- [ ] Every row's meta names who added it; no source is blank.
- [ ] Break it down writes nothing until Add; the draft shows its real cost or "Not priced"; a held Ctrl+Enter drafts once; a spent cap refuses with a reason.
- [ ] Team suggestions write nothing until Add; Dismiss removes them.
- [ ] Start session fills the box and never sends; Edit, Delete, details, run links, Clear done still work.
- [ ] Reduced motion shows end states.
- [ ] `npm run typecheck`, the unit suite, `e2e/todos.mjs` and `e2e/todos-edge.mjs` pass with selectors updated; `docs/design/todos.md` and `docs/agent-notes/todos.md` updated; Reviewer passed.

## 11. Not designed or not verified

Not designed: keep today's behaviour and place in the nearest group.

- Edit and Delete on stored rows, and the Details / Saved context disclosure, run links ("Session N", "R2: ...") and the source link: the board draws only one right-hand button per row. Keep them as small ghost icon buttons and a meta line, in the row's right cluster.
- Which rows get "Open conversation" versus "Start session": the board shows "Open conversation" for a row with a live conversation ("You · conversation open") and "Start session" for the other. The code has two links: `sourceLink` (the run an agent added it from) and `runLinks` (runs the user started from it). Proposed rule: "Open conversation" when the item has a started run that still exists (open the newest), else "Start session"; the source link stays as a text link in the meta line. Owner to confirm.
- Chat's list: Chat mounts the same view (`isChat`); the board is a project page. Chat's To-dos is a top-bar button (SPEC 13.2) owned by the Chat spec; this page must work there with the scope line gone and the same cards.
- Empty, loading and unavailable states of each card; a draft that returns nothing; a draft that fails (show the error in the draft slot, keep the text).
- The 200-item cap (`TODOS_MAX_PER_SCOPE`) when Add N would pass it: refuse with a sentence, add none.
- Home's to-do section (`home-todos`) is the dashboard spec's, not this page's.
- Whether suggestions are per project and per Chat only (as the list is), and how long a suggestion lives.

Not verified: no claim about live provider behaviour (does the model draft useful items, does it follow a propose-versus-add rule) was checked; `docs/agent-notes/todos.md` records the live behaviour as unverified. The renderer was not run. The "done this week" window is my reading of the board's sentence (last 7 days, as SPEC 13.2 uses for Week on Usage); SPEC does not define it for To-dos.
