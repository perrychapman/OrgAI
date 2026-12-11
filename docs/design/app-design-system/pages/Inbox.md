# Needs you (`Inbox`)

> Every decision waiting on the user, and every run that finished since they last looked, laid out like a message client: a list on the left, the open message and its answer controls on the right.

| | |
| --- | --- |
| Screens | `../screens/Inbox.dark.jpg`, `../screens/Inbox.light.jpg`, states: `../screens/Inbox.m2.dark.jpg`, `../screens/Inbox.m4.dark.jpg`, `../screens/Inbox.toread.dark.jpg`, `../screens/Inbox.filter.dark.jpg` |
| Reference markup | `../reference/Inbox.html` (and `Inbox.m2.html`, `Inbox.m4.html`, `Inbox.toread.html`, `Inbox.filter.html`) |
| Generator | `../source/p-inbox.mjs` (markup and the demo state machine), `../source/site.mjs` (frame, helpers) |
| Replaces | `src/renderer/src/views/InboxView.tsx`, `components/inbox/InboxHeader.tsx`, `InboxList.tsx`, `InboxDetail.tsx`, `styles/inbox.css` |
| Build stream | P3 Needs you, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![Needs you, dark](../screens/Inbox.dark.jpg)

States on the board (all are the same markup, only the demo state differs):

| State | What it shows |
| --- | --- |
| `Inbox` (m1) | Permission message open, filter "All". |
| `Inbox.m2` / `Inbox.m4` | Another message selected. m4 is a "Finished" message: opening an unread finished message marks it read, so the context row reads "1 to read". |
| `Inbox.toread` | Show = "To read": the list holds the two finished and stopped runs, the position reads "2 of 2". |
| `Inbox.filter` | The Show listbox open: All 6, To answer 3, To read 2, Answered 1, tick on the current one. |

## 1. What it replaces

The page is renamed for the user to **Needs you** (SPEC.md section 9 item 9, section 13.2). File names, component names, store view id `inbox`, and every `data-testid` stay `Inbox` / `inbox-*`. Only user-facing words change (see section 6).

**This page replaces the existing Inbox. Do not keep the old layout beside it.** Removed: the header with title, summary, kind chips and "Answer in order" (`components/inbox/InboxHeader.tsx:32`), the two glass sections "Waiting on you" and "Finished since you last looked" (`InboxList.tsx:62`), the stacked detail with the "Up next" line and the bordered `inbox-panel` articles (`InboxDetail.tsx:118`), the `styles/inbox.css` classes (`inbox-*`), and the `Inbox` lucide icon in the sidebar.

Kept as it is (move into the new layout, do not rewrite):

| Kept | Where today |
| --- | --- |
| Data: `useInboxData` (waiting from `waitingRuns` + team items, finished from summaries after "seen" time, `markRead`, `markAllRead`, localStorage keys `orgai.inboxSeenAt`, `orgai.inboxRead`, cap 200) | `components/inbox/useInboxData.ts:36`, `lib/inbox.ts:413` |
| Pure helpers: `buildWaiting`, `buildFinished`, `applyFilters`, `filterCounts`, `projectOptions`, `nextSelection`, `stepSelection`, `relativeAgo`, `rowName`, `afterAnswerText`, `selectionText`, the `KeyGuard` functions | `lib/inbox.ts` (tests in `lib/inbox.test.ts`) |
| The answer logic of each card kind (see section 3, "Reply bars") | `PermissionCard.tsx`, `QuestionCard.tsx`, `RuleRequestCard.tsx`, `ProposalCard.tsx`, `MergeReviewCard.tsx`, `McpInstallCard.tsx`, all through `useDecisionAnswer` |
| One count everywhere: sidebar badge (`nav-inbox-count`), the Needs-you popover beside the nav row, this page, Home's Attention column count the same decisions | `InboxView.tsx:61`, `lib/needsYou` (`waitingItems`) |
| Key handling: J / K, arrows, Home / End, Enter, Esc, the `KeyGuard`, arrival focus, answered-item focus hand-off, the live region | `InboxView.tsx:73-363` |
| Selection follows the list (`nextSelection` while rendering) | `InboxView.tsx:109-120` |
| Project filter that falls back to "all" when its project has nothing left | `InboxView.tsx:99` |
| Empty state ("Nothing is waiting on you", `inbox-empty`, "See what is running", `inbox-see-running`) | `InboxView.tsx:401` |

Other places that carry the old word "Inbox" and change with this page (not part of the page, but the same change): sidebar row label, aria-label and rail title (`components/Sidebar.tsx:537-549`), the command palette entry (`lib/commandPalette.ts:95`), the window title `Inbox · OrgAI` (`App.tsx:162`), Home's "Open inbox" button (`components/dashboard/AttentionColumn.tsx:130`, test id `dash-open-inbox`). Their strings become "Needs you" and the sidebar icon becomes the bell (board: `og-nav` item with a bell).

## 2. Layout

Page frame (SPEC.md section 2): `.og-top` (48 px) holds Back / Forward (`.og-hist`, SPEC 13.1), the `h1` "Needs you" and nothing on the right. No top bar buttons. `.og-page.is-full`.

Regions, top to bottom:

1. **Context row** `.og-ctx` (min height 44 px, wraps): the summary sentence `.og-sum`, the Show selector, the search field, the project select, a spacer, then "Mark all as read" (`.og-btn`) at the far right.
2. **Mail grid** `.og-live.is-mail`: two columns `minmax(300px, 400px) minmax(0, 1fr)`, gap `--gutter`, min height 480 px (css 23, 24 `.og-live`).
   - Left: `section.og-card.og-dock` (`aria-label="Messages"`), its `.og-dock-scroll` scrolls, holds `.og-list` of `.og-msg` rows.
   - Right: `section.og-card.og-dock.og-read` (`aria-label="Message"`): a `.og-pv-bar` (previous, next, position, "Open the run"), then the open `.og-mailpane` (header `.og-read-h`, scrolling body `.og-read-b`, reply bar `.og-reply` fixed at the bottom of the pane). Only the body scrolls; the list scrolls on its own.

Breakpoint 900 px (css 23): one column; the list card gets `max-height: 320px` above the message; `.og-read-b` left padding drops from 68 px to 20 px; `.og-read` min height 420 px. Reduced motion: `.og-mailpane` has no animation.

## 3. Elements

### Top bar and context row

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Back, Forward | `.og-hist` `.og-btn.is-ghost.is-sm` | Page history | Forward disabled when nothing ahead | SPEC 13.1. Not part of this page's own code. |
| Title | `.og-top h1` | "Needs you" | none | Was `h1.inbox-title` with `tabIndex={-1}`; keep the `h1` focusable by script: it is the focus target when the list is empty (`InboxView.tsx:204`, `142`). |
| Summary | `.og-sum` | "**3 to answer** · 2 to read" on the board. Numbers: waiting count (`waiting.length`) and unread finished count (`finished.length`), both over all projects and all filters, not the shown list. | none | Keep `data-testid="inbox-summary"` with `data-waiting` and `data-finished` (`InboxHeader.tsx:34`). Wording: see section 6. |
| Show selector | `.og-selwrap`, `.og-sel` ("Show" + bold current), `.og-pop` (width 220 px, `role="listbox"`, `aria-label="Show"`), `.og-opt` per option with `.og-count` and a tick `<i>` | Options and counts: All, To answer, To read, Answered. Counts follow the project filter. | `.is-open` on the button and pop; `.is-on` on the current option | Click an option: sets the filter, closes the menu, keeps the selection if it is still in the shown list, else selects the first shown. Pops from its button (`motion-pop`). Replaces the kind chips (`inbox-chips`, `inbox-chip-*`). |
| Search | `.og-search` + `.og-input` (`aria-label="Search messages"`, placeholder "Search messages") | Nothing stored | empty / typed | **New**. Filters the shown list by sender, project, subject and preview text (plain text match, case-insensitive). Does not change the counts in the summary. |
| Project select | `select.og-select` (`aria-label="Project"`) | "All projects", then one option per project that has an item. The code also appends the count: "Name (n)" (`InboxHeader.tsx:55`); keep the count. Drawn only when more than one project has items (`InboxHeader.tsx:50`). | | Sets `filters.project`. |
| Mark all as read | `.og-btn` | | Hidden when there is nothing unread to mark? Not designed: today the button shows only while the Finished section has rows (`InboxList.tsx:77`). Keep that rule: disabled or hidden when no unread finished message exists. | Calls `markAllRead` (resets the "seen" time and clears the read list). Keep `data-testid="inbox-mark-read"`. |

### Message list (`.og-list`, one `button.og-msg` per item)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Row | `button.og-msg` | One per `InboxItem`, waiting items first (oldest at the top is not guaranteed today: order is `[...waiting, ...finished]` from `useInboxData`), then finished | `.is-selected` (violet wash and 2 px left bar), `.is-answer` (amber square marker), `.is-unread` (violet dot), `.is-done` (quiet, avatar desaturated), `.is-stopped` (danger tag) | Click selects and opens. Keep `data-testid="inbox-row"`, `data-id`, `data-kind`, `data-group`, `aria-current="true"` on the selected row, `tabIndex` 0 only on the selected row and -1 on the rest, and the `aria-label` from `rowName` (`InboxList.tsx:11-21`). One Tab stop for the whole list. |
| Avatar | `.og-avatar` + hue `h1..h8` | Two-letter initials of the sender (`initials` in `lib/layout`), tinted by the agent's role colour when known (as `DecisionCard.tsx:98`) | | Decorative. |
| Top line | `.og-msg-top`: `b` sender, `span` project, `time` | Sender = `item.who`; project = `item.projectName`; time = `relativeAgo(item.at, now)` | | Plain text only: pass every string through `showHidden` and `oneLine` as today (`InboxList.tsx:25-27`). Untrusted. Time shows nothing when `atSource` is `'none'` (team-files item). |
| Subject | `.og-msg-sub` | `item.title` (one line, ellipsis). Bold when `.is-answer` or `.is-unread`. | | Plain text. |
| Preview line | `.og-msg-pre` first `span` | One line of the message body (see "Preview source" below) | | Plain text. |
| State tag | `.og-msg-tag` | `item.kindLabel` while waiting (Permission, Question, Rule, Proposal, Review, New tool, Plan, Team files); "Finished" or "Failed" for ended runs; after an answer "✓ <what was chosen>" in green | | Amber and 600 for `.is-answer`; green for `.is-done`; danger for `.is-stopped`. |
| Empty list | `.og-empty` | "Nothing here." on the board | | Today's strings stay (section 6). Whole-page empty state is separate (below). |
| Key hint | not on the board | `inbox-keys`: "J K move", "Enter go to the main action", "Esc back to the list" (`InboxList.tsx:92`) | | **Not designed: keep.** Place it as a quiet line under the list card or in the `title` of the previous / next buttons. Keep `data-testid="inbox-keys"`. |

Preview source (the board's preview sentences and bodies are invented sample copy; build from real fields): permission = the request `summary` or the command's first line; question = first line of the question text; rule request = the first rule; merge = "N files changed" with the branch; proposal = `proposal.title`; install = the server name; plan = "Plan: blocked and needs your decision"; finished / failed = `item.who` (the run's one-line outcome, or the error first line for a failed run). Subject = `item.title` as built by `buildWaiting` / `buildFinished` (`lib/inbox.ts:164-246`); the board's "Can I run npm install?" is not a real string.

### Message pane

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Pane bar | `.og-pv-bar` | `‹` and `›` (`.og-btn.is-sm`, `aria-label` "Previous message" / "Next message"), position "1 of 6" (`.og-mono.og-muted`, counted in the shown list), spacer, "Open the run" link | Buttons disabled at the ends (no wrap, `stepSelection`) | Previous / next call the same `move(-1)` / `move(1)` as J / K (`InboxView.tsx:246`). "Open the run": `openRun(item)` (`InboxView.tsx:365`). Hidden for a `team` item (`openRun` returns early), where the reply bar carries "Review team changes". Keep `data-testid="inbox-open-run"`. Today's label is "Open in run" (waiting) and "Open run" (finished); see section 6. |
| Header | `.og-read-h`: large avatar `.og-avatar.is-lg`, `.og-row-title` "<sender> to you", `.og-row-meta` "<project> · <run>", right: `.og-mono.og-muted` time | Sender, project, run name; time = absolute time (`formatDateTime`, as the old title attribute) | | Plain text. The run name comes from the run summary (`displayRunName`); not on `InboxItem` today: read it from the store with the `runId`. |
| Subject | `h2.og-read-sub` | `item.title` | | Plain text. |
| Body | `.og-read-b` + `.og-p`, `.og-code` (command block), `.og-line` with `.og-attach` (attachment tiles), `.og-muted` (facts line) | The body of the message: the real content of the card, see "Message bodies" | | Scrolls. Never takes focus. |
| Reply bar | `footer.og-reply` | The answer controls for the kind, see "Reply bars" | `.is-done` variant after an answer | Fixed at the bottom of the pane; never scrolls away. |
| Done bar | `footer.og-reply.is-done` | `.og-status.is-done` "You answered: 50" or "You: Allowed once", spacer, "Undo", "Open the run" link | | See "Answered messages" and section 5: Undo is not buildable as drawn. |
| Whole-page empty | `EmptyState` (keep) | "Nothing is waiting on you" and the sentence naming how many teams have a run going, button "See what is running" | | Keep `inbox-empty`, `inbox-see-running`. Not designed on the board: restyle with `.og-empty`. Shown instead of the grid (`InboxView.tsx:401`). |
| Nothing picked | | "Pick an item to see it here." | | Today's string; keep for the case with no selection. |
| Live region | `.sr-only` | Spoken text, see section 8 | | Keep `data-testid="inbox-live"`, `role="status"`, `aria-live="polite"`. |

### Message bodies: what each kind shows

The board writes a short prose paragraph ("The tests need one package that is not installed yet...") before the command. The app has no such paragraph. Build the body from the card's real content, in the same order the card shows it today, as plain text:

| Kind (`InboxItem.kind`) | Body content today (keep all) |
| --- | --- |
| `permission` | The tool summary (when there is no command), the command or tool input in `.og-code` (`PermissionCard.tsx:344-358`, with "Show full command" for a long one), badges "Hidden characters" and the command badge, the location line (`perm-location`), the "starts read-only" line for Chat (`perm-quick-readonly`), the prior-allows line, the glance sentence for what Allow for session / Always allow do and its rule chips (`perm-rule-chip`), the "Fewer prompts: permission settings" link (`perm-settings-link`), and the explanation list `perm-scopes`. Hidden characters are made visible with `showHidden`. |
| `question` | The full question (a multi-line question is shown whole, line by line: `question-full`), then the options (with their descriptions), then the free-text field when `allowFreeText`. |
| `rules` | The rule list (`code` per rule with "broad or destructive" / "whole tool" badges), the reason (`rules-reason`), "Broad rule" badge. |
| `proposal` | The proposal's own body: title, the diff or items, secrets help, effect sentence (`proposal-effect`), target badge (`proposal-target-badge`). Can be long. |
| `merge` | Check facts (`merge-facts`), "N files changed: ...", the diff stat, "Show patch" toggle revealing the diff. |
| `install` | The server, command, pin state, scope radios ("Scope below decides how long it stays"), the reason. |
| `plan` | "This one is answered in the run." (`AnswerInRun`) |
| `team` | "The team files changed on disk. Approve or refuse each change on the Team tab." |
| `finished` | "The run finished. Nothing is waiting on you.", minutes, cost (`money`, hidden when 0: unknown cost is never shown as zero). The board adds attachment tiles and "3 agents": **New**, see section 5. |
| `failed` | "The run stopped with an error. Nothing is waiting on you.", the error first line (`errorFirstLine`, 240 characters), minutes, cost. |

Every string from an agent, a command, a branch name, a file name or a commit subject is untrusted text: React text only, never Markdown or HTML (CLAUDE.md "untrusted text is plain text").

### Reply bars: every kind, with the controls it has today

`.og-reply` holds one `.og-line` of buttons. The primary action is the leftmost button (`.og-btn.is-primary`). A destructive action sits apart at the right (a spacer before it, `.is-danger`). A free-text field, when the kind has one, is a row above the buttons (`.og-input` with a Send button), as on the board.

| Kind | Controls (labels from the code unless marked) | Calls (exists) | Notes |
| --- | --- | --- | --- |
| Permission | **Allow once** (primary) · **Allow for this session** (board and SPEC 13.2 name; the code says "Allow for session", `PermissionCard.tsx:257`) · **Always allow in this project** · spacer · **Deny** (danger) | `decideIn(runId, id, {behavior, scope})` (`InboxDetail.tsx:35`) | Offer exactly what `permissionOffer`, `scopeLimit`, `scopeCopy` allow today: a reference-folder request or one the provider's auto mode blocked (`autoModeDenial`) offers Allow once and Deny only, and the auto-mode reason (`perm-auto-denied`) must stay in the body with Allow once pointing at it by `aria-describedby`; a Chat request (`maxScope` session) has no project button; "Always allow in this project" only when it saves something (`docs/agent-notes/renderer.md` "Auto mode denial card"). After Always allow the receipt line with its remove-rule undo (`setAlwaysAllowReceipt`, `decisionCard.ts`) is kept. |
| Question | The options as buttons; the free-text field with **Send**; for `allowMultiple`, checkboxes and **Submit** | `answerQuestionIn(runId, id, {selected, text})` | Today options are radios (or checkboxes) plus **Submit**, disabled until something is chosen (`QuestionCard.tsx:69`); free text shows only when `allowFreeText`, placeholder "Or answer in your own words" / "Anything to add? (optional)", Ctrl+Enter sends. The board turns each option into a one-click button. Build: single-choice without free text = option buttons that answer on click; single-choice with free text, or `allowMultiple` = keep select then Submit. Open question 1. The board's "as suggested" primary has no data source (section 5). |
| Rule request | **Allow for this run** (primary) · **Always allow for project** (hidden on a Chat or build run: `restricted`) · optional note field "Note if you deny (optional)" (placeholder "What to do instead") · spacer · **Deny** (danger; sends the note) | `permissions.decideRequest({runId, requestId, decision})` | `RuleRequestCard.tsx:60-72`. |
| Proposal | **Approve** (primary; label "Apply to App settings" or "Apply to <name>" for settings kinds) · **Request changes** (swaps the bar to a feedback field and **Send feedback** + **Back**) · **Decline** or **Not now** (swaps to **Decline** + **Back**) · **Skip** (MCP proposals only) | `setup.decide({runId, proposalId, decision})` | `ProposalCard.tsx:216-262`. Keep the three modes (`idle`, `revise`, `decline`) and test ids `proposal-approve`, `proposal-revise`, `proposal-decline`, `proposal-decline-send`, `mcp-proposal-skip`. The reply bar changes content in place; it never grows past two rows. |
| Merge review | **Merge** (primary) · **Hold for later** · **Show patch** / **Hide patch** (a ghost toggle that shows the diff in the body) · spacer · **Discard** (danger, opens the confirm dialog "Discard <agent>'s changes?" with "Discard changes") | `runs.decideMerge({runId, reviewId, decision})` | `MergeReviewCard.tsx:41-62`. Discard is never one click: the dialog stays. |
| New tool (MCP install) | **Approve** (primary; "Retry" after an error; "Add for this chat" on a Chat run) · spacer · **Deny** ("Don't add" on a Chat run) | `McpInstallCard` `answer(true/false)` | Approve is disabled for an unpinned version with the title "Only pinned versions can be approved". Test ids `mcp-install-approve`, `mcp-install-deny`. Scope radios live in the body. |
| Plan (blocked) | **Answer in run** (primary) | `openRun(item)` → `jumpToDecision` | `InboxDetail.tsx:209`. Test id `inbox-answer-in-run`. Also the fallback for any kind whose run holds no such card. |
| Team files | **Review team changes** (primary) | `openTeamFilesDecision(projectId)` | Test id `inbox-team-open`. |
| Finished | **Open the files** (primary) · **Open the run** · spacer · **Mark as read** (ghost) | board's three are new for the first; Open the run = `openRun` (marks read, `focusRun`); Mark as read = `clear` (`markRead`) | Today: **Open run** (`inbox-finished-open`) and **Clear** (`inbox-finished-clear`). "Open the files": needs a route to the run's Files tab, see section 5. |
| Failed | **Try again** (primary) · **Open the run** · spacer · **Mark as read** | | "Try again" is new, see section 5. |

Every answer button is a visible button. Nothing here answers by itself, and Esc never answers (`InboxView.tsx:352`).

### Answered messages

The board keeps an answered message in the list: row `.is-done`, tag "✓ Allowed for this session", and a pane reply bar `.is-done` reading "You answered: 50" (a question) or "You: Allowed once" (a permission), with Undo and "Open the run". The board's Show menu has an "Answered" entry with a count.

Today an answered decision leaves the data and the list; nothing remembers it. **New**: see section 5.

## 4. Interactions

| Interaction | What happens | Status |
| --- | --- | --- |
| Click a row, J, K, ArrowUp / ArrowDown (focus in list), Home / End (in list), `‹` / `›` | Moves the selection one step, never wraps. With focus in the list, focus moves to the row (`focusRow`, scrolls it into view); elsewhere the live region says where the selection went (`selectionText`). A held key (`repeat`) never moves. | Exists (`InboxView.tsx:246-260`, `311-363`). Previous / next buttons are Changed (new buttons on the same `move`). |
| Open a message | The message fades in with a 4 px rise (`motion-view`, keyed on `item.id`, `InboxView.tsx:430`); the list highlight is instant. An unread finished message is marked read when opened (board m4). | Exists (motion). Mark read on open: **Changed**: today a finished item is marked read only by Open run or Clear (`InboxView.tsx:368`). Open question 2. |
| Enter on a row (or on the page body) | Moves focus to the message's main action: `.inbox-main`, else the primary button in the reply bar, else the first field or button (`focusMainAction`, `InboxView.tsx:50`). Fresh press only; a repeat does nothing. | Exists. Selectors move from `.decision-footer .btn.primary` to the reply bar's `.og-btn.is-primary`; keep the order of the fallbacks. |
| Esc inside the message pane | Focus goes back to the selected row. Esc never answers. | Exists (`InboxView.tsx:352`). |
| Answer a message | The reply bar swaps to the answer (`motion-view`); the next message that is **waiting** opens (board: "Answering selects the next message that is waiting"). The old code selects the item that followed in the list (`nextSelection`), waiting or not. | Changed: select the next waiting message first, else `nextSelection`. |
| After an answer, focus | Focus lands on the next ROW, never on a card's action, so a key still held from the answer, or a second press, cannot reach the next request. Announced with `afterAnswerText` ("Answered. Next: ...", "Cleared.", "Answered. Nothing is waiting on you."). | Exists (`InboxView.tsx:126-149`). Keep. |
| Show menu | Click opens; arrow keys move; Enter or click chooses and closes; Esc closes. While it is open the Inbox keys stay out of its way (`KEY_OWNER_ROLES` already includes `listbox` and `option`). | Changed (replaces chips). Roles: use `role="listbox"` / `role="option"`; native `aria-haspopup`. |
| Search field | Typing filters the list. J / K / Enter / Esc do not fire while the user types (`typingTarget`). | New. |
| Project select | Filters; counts in the Show menu follow it. | Exists. |
| Mark all as read | `markAllRead`. | Exists. |
| Open the run | `openRun`: finished or failed item = `markRead` then `focusRun(projectId, runId)`; waiting item = `jumpToDecision(projectId, runId, key)` (a plan item passes no key). | Exists. |
| Arrive on the page | Focus goes to the first row (or the `h1` when empty) in the next frame, unless focus is already inside the page, in a text field, or a dialog is open. The Enter or Space that activated the sidebar row may still be down: while it is, a fresh Enter on a row does nothing, until its key-up (`keys.whenReleased`). Arriving never puts focus into the first message's reply bar (`decisionFocus.suppress = true`). | Exists (`InboxView.tsx:171-211`). |
| Key-repeat guard (`KeyGuard`) | Capture-phase `keydown` / `keyup` on the document track `Enter` and Space (`GUARDED_KEYS`). When focus enters the message pane from outside, every guarded key that is down is blocked until released (`guardArrive`). After Enter on a row moved focus to the action, a fresh Enter or Space is also swallowed for 400 ms (`ENTER_DWELL_MS`). A repeating keydown (`e.repeat`) never presses a button. Window blur resets the guard. Plain Enter in a textarea is a new line, not a press (Ctrl or Cmd+Enter still counts). | Exists (`lib/inbox.ts:348-385`, `InboxView.tsx:272-305`). **Must be kept unchanged and attached to the new `.og-read` pane** (`onFocus` and `onKeyDownCapture` on the pane, as on `section.inbox-detail-pane` today). CLAUDE.md: an action that spends or weakens a gate asks, with key-repeat guards. |
| A decision card never takes focus from a text field | The cards take focus on mount only when the user is not typing elsewhere (`typingElsewhere`, `DecisionCard.tsx:171`), waiting for all keys to be up (`whenKeysReleased`). On this page the list moving the selection by itself sets `decisionFocus.suppress`, so the next message does not take focus either (`InboxView.tsx:117`). The search field and any reply text field count as text fields. | Exists. Keep `decisionFocus`, `typingElsewhere`, `focusIsFree`; the new reply bar must call them, not its own focus code. |
| Reply bar button, Allow once etc. | See "Reply bars". A press while the card is `busy` is ignored (`useDecisionAnswer`). Errors show in a banner at the top of the body, role alert. | Exists. |

## 5. New functionality

| Item | What the user gets | Work needed | Rule |
| --- | --- | --- | --- |
| Answered messages and the "Answered" filter | A decided message stays in the list with what was chosen. | Renderer only for the current app session: the store already receives `permission.resolved`, `question.resolved`, `rules.resolved`, `merge.resolved`, `proposal.resolved`, `mcpInstall.resolved` (`src/shared/types.ts:4257-4338`, `store/useAppStore.ts:2462`) with the decision and `decidedBy`. A new store slice keeps the last N answered items (suggest 50) with title, sender, project, choice text and time. Surviving a restart needs persistence (main or localStorage): not decided. | Untrusted text stays plain text. Auto-answers (`decidedBy`) must say who decided. |
| Undo on an answered message | Board shows "Undo" on every answered message. | **Not buildable as drawn**: an answer is delivered to the run and cannot be taken back. The only real undo today is removing the rules an "Always allow" saved (the receipt line, `setAlwaysAllowReceipt`). Build "Undo" only for that case, labelled "Remove the saved rule"; hide it elsewhere. Open question 3. | Weakening a gate must be visible and reversible only where it is. |
| Search | Filter by text. | Renderer only. | Plain text matching. |
| Show filter | One selector replaces the kind chips. | Renderer only. The kind filter (Permissions, Questions, Reviews, Proposals, Other, Finished: `FILTER_LABEL`, `lib/inbox.ts:15`) is not on the board. "Nothing the app can do today may be lost": keep it as a second group inside the Show listbox, under the four board options (nearest group). Open question 4. | |
| Previous / next buttons and "1 of 6" | Same as J / K. | Renderer only. | Key-repeat guard unchanged. |
| Unread-on-open | Opening a finished message marks it read. | Renderer only (`markRead`). | |
| Finished message facts and attachments | Board shows file tiles ("Partner draw", "Cover memo"), "12 minutes · $0.84 · 3 agents". | Today only minutes and cost are shown. Agent count: from the run summary. File tiles: need the run's outputs list (the Files tab index, `window.orgai` outputs API, not checked). Renderer only if the outputs are already in the store, else IPC. Not verified. | Unknown cost is never shown as zero. |
| Open the files | Jump to the run's Files tab. | Renderer only if a store action exists to select a project's Files tab with a run; not verified. | |
| Try again (failed run) | Start the same task again. | The board does not say if it starts at once. A start spends money: it must open New run prefilled with the same task (or ask), never start by itself. Renderer work if the task text is in the run summary (not verified). | CLAUDE.md: an action that spends opens New run or asks, with key-repeat guards. |
| Suggested answer | Board: the first answer is the primary button, labelled "as suggested". | `UserQuestion` has no suggested flag (`types.ts:2465`). Fallback, renderer only: the first option is primary. Real marker needs `types.ts`, the harness tool schema and the prompt. | |

## 6. Copy

Strings on the board, with the code string where they differ. "Build" says which to use. Rule: where the board and the code differ and SPEC.md lists no rename, the code wins and the difference is flagged.

| Where | Board | Code today | Build |
| --- | --- | --- | --- |
| Page name, sidebar, title, palette | Needs you | Inbox | Needs you (SPEC 9 item 9, 13.2). Alternatives the owner was offered: "Requests", "Team messages". Window title "Needs you · OrgAI". |
| Summary | "3 to answer · 2 to read" | "N waiting on you · M finished" (`summaryText`) | Board wording; it matches the filter names SPEC 13.2 gives. Flag: not listed as a rename. |
| Show options | All, To answer, To read, Answered | chips: All, Permissions, Questions, Reviews, Proposals, Other, Finished | Board (SPEC 13.2). Kind names are kept as the extra group. |
| Search | Search messages | none | Board. |
| Mark all | Mark all as read | "Mark all read" (`InboxList.tsx:82`) | Code wins: "Mark all read". Flag. |
| Row tags | Permission, Question, Finished, Stopped | Permission, Question, Rule, Proposal, Review, New tool, Plan, Team files, Finished, Failed (`KIND_LABEL`) | Code. A failed run is "Failed", not "Stopped". Flag. |
| Permission buttons | Allow once, Allow for this session, Always allow in this project, Deny | Allow once, Allow for session, Always allow in this project, Deny | Board for the second (SPEC 13.2 spells it out). |
| Question | "50, as suggested", other options, "Or type another answer" + Send | options, "Or answer in your own words" / "Anything to add? (optional)", Submit | Code for the field text; Send as the field's button label only if the question has free text. |
| Finished buttons | Open the files, Open the run, Mark as read | Open run, Clear | Board ("Open the run", "Mark as read"). Test ids stay. |
| Failed button | Try again | none | Board. |
| Waiting open link | Open the run | "Open in run" | Board. |
| Subject on an ended run | "Finished: Draft the partner draw" | run name only | Code: `item.title`. |
| Position | "1 of 6" | none | Board. |
| Undo bar | "You answered: 50", "You: Allowed once" | none | See section 5. Spoken forms: `afterAnswerText`. |
| Empty list under a filter | "Nothing here." | "Nothing matches these filters." and "Nothing is waiting on you." | Code. |
| Whole page empty | not drawn | title "Nothing is waiting on you"; "No team has a run going. Anything they need from you appears here." or "N team(s) has/have a run going. ..."; button "See what is running" | Code. |
| Time | "2m", "14m", "1h", "Yesterday" | "just now", "5 min", "3 h", "2 d" (`relativeAgo`) | Code. Flag. |
| Message bodies | sample prose | no prose | Never build the sample prose. |

All names, projects, runs and times on the board are invented sample data.

## 7. Motion

From SPEC.md section 14.4 "Needs you":

| What moves | How | Recipe |
| --- | --- | --- |
| Open a message | the message fades in with a 4 px rise; the list highlight is instant | `motion-view` |
| Answer | the reply bar swaps to the answer; the next waiting message opens | `motion-view` |
| New message | its row rises in with one ring; the badge pings | `motion-enter`, `motion-ring`, `motion-ping` |
| Show menu | pops from its button | `motion-pop` |

Also (SPEC 14.4 page list): the "Needs you" request on a project rises in with one ring and the agent turns amber and breathes (`motion-enter-xl`, `motion-ring`, `motion-breathe`); the row's amber marker breathes as today (`motion-breathe` on `inbox-dot.waiting`). Reduced motion and Pause motion: end states only. The board plays its own demo loop (auto-selecting every 3.5 s) with a "Motion playing" pill; that loop is a demo and is not built.

## 8. Accessibility

- The list is one Tab stop: the selected row has `tabindex="0"`, the others -1, `aria-current="true"` on the selected one, each row's `aria-label` is `rowName` ("Permission: <title>, <who>, <project>, <time> ago"). The board's rows are plain buttons; the roving tabindex stays.
- Regions: the list card is `aria-label="Messages"` (board) where today it is "Inbox items" (`InboxList.tsx:62`); the message card is `aria-label="Message"` (board) where today it is "Selected item" (`InboxView.tsx:428`). Keep `data-testid` values; flag the label change.
- Show selector: button with `aria-haspopup="listbox"`; the pop is `role="listbox"` with `aria-label="Show"`; options `role="option"` with the current one marked (`aria-selected`). Add `aria-expanded` (not in the board markup).
- Previous / next buttons have `aria-label`s on the board.
- Live region: `role="status"` `aria-live="polite"`: selection by J / K when focus is not in the list; "Answered. Next: ..." after an answer; the same words twice in a row are spoken again (clear, then set on the next frame, `InboxView.tsx:89`).
- Reply bar: a `footer` with the buttons in reading order, primary first; Deny last. A group label such as "Answer" is not on the board: add `role="group"` and an `aria-label` naming the kind.
- Colour is never the only signal: the amber square, the violet dot and the tag word say the same.
- Focus order: search, Show, project, Mark all, list (one stop), previous, next, Open the run, message body links and the code block (focusable when long, as `perm-command` is), reply bar. Esc from the pane returns to the row.
- The board's demo `onClick` on a `button` is not the contract: build with real `<button>` elements.
- Contrast: use the tokens in `orgai.css`; light theme screenshot `../screens/Inbox.light.jpg`.

## 9. Tests

e2e: all Inbox checks are in `e2e/dashboard.mjs` (lines about 1762-2040, prefixes "IB"). Other scripts touch only the nav row: `e2e/layout.mjs:500` (`nav-inbox` in the Tab order), `e2e/dashboard.mjs:394` and `892` ("Open inbox" button `dash-open-inbox`, its text must change to the new name).

Selectors used today and what happens to them:

| Test id or selector | Used for | After this change |
| --- | --- | --- |
| `nav-inbox`, `nav-inbox-count` | sidebar row and badge | Keep ids; text becomes "Needs you". |
| `inbox-view`, `inbox-detail-pane`, `inbox-detail`, `inbox-row`, `inbox-live`, `inbox-summary` | root, pane, rows, announcements, counts | Keep. `inbox-summary` still carries `data-waiting`, `data-finished`. The pane test id moves to the new `.og-read` section. |
| `inbox-chips`, `inbox-chip-all`, `inbox-chip-permission`, `inbox-chip-finished`, `aria-pressed` | kind chips | **Update**: chips are replaced by the Show listbox. Give options ids such as `inbox-filter-<value>` and the button `inbox-filter`. |
| `inbox-answer-order` | "Answer in order" | The board has no such button. Keep it (open question 4) or drop the checks. |
| `inbox-section-waiting`, `inbox-section-finished`, `inbox-mark-read` | the two glass sections | **Update**: no sections; "Mark all read" keeps `inbox-mark-read`. |
| `inbox-finished-open`, `inbox-finished-clear`, `inbox-open-run`, `inbox-answer-in-run`, `inbox-team-open`, `inbox-main` | panel buttons | Keep ids on the new buttons; `inbox-main` marks the main action for `focusMainAction`. |
| `inbox-empty`, `inbox-see-running` | empty state | Keep. |
| `.decision-footer .btn.primary`, `article.decision-card[data-kind=permission]` inside the pane (`dashboard.mjs:1854`, `2035`) | the answer button and card | **Update**: the card shape changes. Either keep `data-kind` on a wrapper and mark the reply bar so the selector still finds the primary button, or change the selector in the same change. |
| `upnext` (`inbox-upnext`) | "Up next" line | Removed with the layout; delete the check. |
| `inbox-keys` | key hint | Keep. |

Add: search filters rows; the Show menu counts follow the project filter; previous / next and the position text; answering selects the next waiting message; an answered message stays in the list (once built); reply bar per kind (permission variants, question, rules, proposal modes, merge with the discard dialog, install, plan, team, finished, failed); the guard still holds in the new reply bar (the existing hold-Enter checks run against the new markup).

Unit tests: `lib/inbox.test.ts` (keep; add the new filter functions and the "next waiting" selection rule), `lib/decisionCard.test.ts`. Run `e2e/motion.mjs` for the new surfaces (SPEC 14.5).

## 10. Done when

- [ ] Layout matches `../screens/Inbox.dark.jpg` and `Inbox.light.jpg` at 1440 px and at 760 px (one column, list above the message).
- [ ] The five states on the board are reachable: any message selected, the To read filter, the Show menu open with counts.
- [ ] Every element in section 3 is present; the sidebar row, palette entry, window title and Home button say "Needs you".
- [ ] Every card kind that appears today appears as a message with its own reply bar and the controls listed in section 3.
- [ ] Deny and Discard sit apart; Discard still asks; Esc never answers.
- [ ] The `KeyGuard` behaves as before in the new pane: a held Enter that opened the page, moved focus to the action, or repeats, answers nothing.
- [ ] A text field is never robbed of focus by a message or a reply bar; focus after an answer lands on a row.
- [ ] No old classes (`inbox-*` in `styles/inbox.css`), no chips, no glass sections, no "Up next" line remain.
- [ ] Agent, command, branch, file and commit text is plain text.
- [ ] `npm run typecheck`, `npm test`, and `e2e/dashboard.mjs` (updated selectors) pass.

## 11. Not designed or not verified

Not designed: keep today's behaviour.

- The kind filter (Permissions, Questions, Reviews, Proposals, Other, Finished) and the "Answer in order" button have no place on the board. Keep both, placed with the nearest group (Show listbox second group; a secondary button beside "Mark all read" while anything waits).
- The key hint line (`inbox-keys`), the whole-page empty state, "Pick an item to see it here.", "Nothing matches these filters.".
- The Needs-you popover next to the nav row (`nav-split` in `Sidebar.tsx`) and the project top bar "Needs you · N" chip (`topbar-needs-you`, `App.tsx`): the board shows neither; keep both.
- The decision cards in the run view (`DecisionTray`) are a different surface (SPEC 6a, the Live board). Both surfaces need the same answer logic. Recommended: split each card into its answer logic and its body, so the Inbox reply bar, the Live stream item and the Chat stream item render from one source. The page spec for Live owns the stream item; open question 5.
- Narrow window behaviour below 760 px beyond the 900 px rule.
- Error states: a failed answer shows the card's own banner (`useDecisionAnswer`); the board draws none.
- The setup-run cards ("The Architect" as sender) and the proposal body diffs (`proposals/*`, `org-diff`): re-skinned only by the shared body styles.

Open questions for the owner:

1. One-click answers for a question: confirm that clicking an option answers at once (the board), against today's select then Submit. Multi-choice and free text keep Submit.
2. Mark a finished message read just by opening it (board m4), or only through "Mark as read" / "Open the run".
3. Undo: build only "Remove the saved rule" after Always allow, and drop it elsewhere.
4. Where the kind filter and "Answer in order" go.
5. One shared card implementation for Needs you, Live and Chat.

Not verified: that "Open the files" and file tiles have a store or IPC source; that "Try again" can read the run's task text; how long answered messages should be kept; the exact current wording of every `perm-*` line (read from `PermissionCard.tsx` only in part); light theme contrast; macOS.
