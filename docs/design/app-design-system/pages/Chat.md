# Chat (`Chat`)

> One assistant, no folder, no team: a single screen that never switches. The chat box is fixed at the bottom; the middle shows a greeting and recent chats, and becomes the conversation in place when you open or start one.

| | |
| --- | --- |
| Screens | `../screens/Chat.dark.jpg`, `../screens/Chat.light.jpg`, states: `../screens/Chat.menu.dark.jpg`, `Chat.typing.dark.jpg`, `Chat.tools.dark.jpg`, `Chat.stream.dark.jpg`, `Chat.done.dark.jpg`, `Chat.back.dark.jpg`, `Chat.old.dark.jpg` |
| Reference markup | `../reference/Chat.html` and `Chat.<state>.html` for the seven states |
| Generator | `../source/p-chat.mjs` (`chatPage`, `CHAT`, the scripted demo), `../source/p-pages.mjs:225-253` (top bar buttons) |
| Replaces | `components/assistants/ChatStartPage.tsx`, the Chat branch of `views/LiveRunView.tsx` (`AssistantStart`, the run workspace for the `quick` virtual project), the project top bar and tab strip for `quick` (`App.tsx:177-190`, `257-310`), `RunTabs`/`RunActions` on Chat, `styles/new-run.css` rules used only by the Chat start page |
| Build stream | P4 Chat and helpers, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

Helpers share this screen: see `Helpers.md`.

![Chat, dark](../screens/Chat.dark.jpg)

The seven states (one markup, scripted by the demo in `p-chat.mjs`; the demo's timeline is `t` in 450 ms ticks):

| State | Shows |
| --- | --- |
| `Chat` (home) | Greeting, "Recent chats" card with 3 rows, three suggestion chips above the chat box. |
| `Chat.menu` | The Model selector open, popping upward from the chat box: three options, a tick on the current one, footer "Applies from your next message." |
| `Chat.typing` | The prompt typed into the chat box with a caret. |
| `Chat.tools` | After Send: "‹ Chats", title, "Working", your message, one tool line "Read notes/week-49.md" running. The button reads **Stop**. |
| `Chat.stream` | Two finished tool lines, then the assistant's reply streaming with a caret. Still Stop. |
| `Chat.done` | Reply complete, "Finished", cost in the header, two follow-up chips under the reply. The button is Send again. |
| `Chat.back` | Back on the greeting; the new chat is the top row of Recent chats (green wash, "Finished"). The count reads 4. |
| `Chat.old` | A recent chat opened in place. Same header, no streaming. |

## 1. What it replaces

**This page replaces the current Chat. Do not keep the old layout beside it.**

Today Chat is a "virtual project" (`quick`) that is shown like a project (`docs/design/assistants-ui.md` "What the user sees"):

- A project top bar with the `h1` "Chat", tabs **Live**, **History**, **To-dos** (with a count), and the "Needs you · N" chip (`App.tsx:177-190`, `257-310`).
- Under Live: the run strip with session tabs (`RunTabs`) and run actions (`RunActions`), then either the start page (`ChatStartPage`) or the run view (`RunView`: conversation or org-chart canvas, stage tabs, side panel).
- The start page: intro, three example chips under a hint, the `Composer` (button "Start"), then a quiet options area: a summary line with "Change in App settings", a Team disclosure (One assistant / Use the app's default team), the "Let it make changes" switch, and "Work in a folder instead" (`ChatStartPage.tsx:145-306`).

Removed: the project top bar and its three tabs for Chat, the run strip and session tabs for Chat, the canvas and side panel for Chat (a Chat run is always the conversation), the start page's intro / examples / options layout. Run stage tabs (Conversation, Plan, Usage, Files, Logs) and RunMeta are not on the board: see "Not designed" in section 11.

Where the three tabs go (SPEC.md section 9 item 13, section 13.2):

| Today | New home |
| --- | --- |
| **Live** tab (start page, the running chat) | This one screen. |
| **History** tab (`RunHistory` for the `quick` project, with the Folder column and "Save as project") | The "All chats" link in the Recent chats card, which opens the History page filtered to Chat. The History page spec owns the list; the Chat-only parts (Folder column `history-folder`, row action `history-save-as-project`) must survive there. |
| **To-dos** tab (`TodosView` for the `quick` scope, count `todos-tab-count`) | A "To-dos" button with the open count in the top bar, top right, before "New chat". It opens the To-dos page for Chat's list (`todoScopeFor`, `useOpenTodoCount`, `App.tsx:172-174`). |

Kept as it is:

| Kept | Where today |
| --- | --- |
| Virtual project `quick`, `startQuick`, `runs.startQuick(QuickRunInput)`, `openAssistant('quick')`, `openNewChat()` and its accelerator Ctrl/Cmd+Shift+N, `assistantSeed` (Help > Ask OrgAI about itself seeds "How do I ") | `store/useAppStore.ts:688`, `components/assistants/ChatStartPage.tsx:59-83` |
| The `Composer` behaviour: Enter sends (Shift+Enter is a new line), Ctrl/Cmd+Enter also sends, a held key never sends, drafts per `draftKey` (`newRunDraftKey`), image attach and paste, the length limit `QUICK_RUN_MAX_PROMPT_CHARS`, errors keep the draft (`composer-error`), `focusToken`, `linkedStart` for to-do drafts with `TodoDraftNote` | `components/Composer.tsx:300-337`, `ChatStartPage.tsx:167-188` |
| The live model switch and its rules (CLAUDE.md "Renderer live model selection") | `components/LiveModelSwitch.tsx`, `lib/liveModelSwitch.ts` |
| The live permission chip (`runs:setPermissionMode`) | `components/runSettings/LivePermissionMode.tsx` |
| The transcript model: `TranscriptPanel` rows, tool humanising (`lib/transcriptRows`), Markdown, media parts, "Load earlier", follow-the-end scroll (`useTranscriptFollow`), "Show thinking" | `components/TranscriptPanel.tsx`, `views/LiveRunView.tsx:1120-1311` |
| Permission, question, rule, MCP-install and proposal cards for Chat decisions, their Chat wording (`lib/chatPermissions.ts`) and `maxScope` 'session' behaviour | `PermissionCard.tsx`, `docs/design/assistants-ui.md` "Chat asks for permissions" |
| Interrupt turn and End session actions; "Save as project"; the ended-chat line | `components/RunActions.tsx:60-110`, `LiveRunView.tsx:1591-1599` |
| `data-testid`: `assistant-start-quick`, `nav-assistant[data-id=quick]`, `run-conversation`, `conversation-transcript`, `live-model-*`, `chat-*` where the control survives | see section 9 |

## 2. Layout

Page frame: `.og-top` (48 px): Back / Forward, the `h1` "Chat", then on the right `Replay demo` (demo only, not built), a ghost link **To-dos** with its count (`.og-count`), and **New chat** (`.og-btn.is-sm`). `.og-page.is-full.is-chat` (padding bottom 16 px). SPEC.md section 2 says Chat is `is-narrow` (860 px); the board is the source of truth: full page, with the column limited to 780 px by `.og-chat-col`. Flag: SPEC text and board differ.

`.og-chat` is a flex column, gap 12 px:

1. **Middle** (flex 1, own scroll): either `.og-chat-home` (greeting and recent chats) or `.og-chat-thread` (conversation). Exactly one is visible; the other is `og-hide`. Each has a centred `.og-chat-col` (max width 780 px). Home content is vertically centred (`margin: auto`); the thread fills the height.
2. **Chat box** `.og-chat-box` (flex none, fixed at the bottom): `.og-chat-col` holding the suggestion chips (`.og-chat-try`, home only) and `.og-composer`.

The sidebar, top bar and chat box do not move when the middle swaps. Window under 700 px: the greeting drops to 22/30 and the user bubble can use 88% of the width. Rail sidebar at 1180 px or less (SPEC 2).

## 3. Elements

### Top bar

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Back, Forward | `.og-hist` | | | SPEC 13.1. |
| Title | `h1` | "Chat" | | The window title keeps `Chat · OrgAI`, with the run name when one is open (`App.tsx:158`). |
| To-dos | `a.og-btn.is-ghost.is-sm` + `.og-count` | "To-dos" and the open count of Chat's list | count hidden at 0? Not designed: show the count only when above 0, as the tab did (`count: openTodos ?? 0`, `App.tsx:182`; keep `todos-tab-count` semantics) | Opens the To-dos page for scope `quick`. **Changed** (was the tab). |
| New chat | `.og-btn.is-sm` | "New chat" | | `openNewChat()`: back to the greeting with an empty box. Keeps Ctrl/Cmd+Shift+N. |
| Replay demo | `.og-btn.is-ghost.is-sm` | | | Demo only. Do not build. |

### Home (`.og-chat-home`)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Hero | `.og-chat-hero`: `.og-mark` (36 px logo), `h2.og-chat-hi` (26/34, display face), muted sentence | "What can I help with?" and "One assistant. No folder, no team." | | Static. See section 6 for the copy conflict with today's folder and team options. |
| Recent chats card | `.og-card`, `.og-card-h` (`h2`, `.og-count`, spacer, link "All chats") | Title "Recent chats", number of rows, link to History | | "All chats" opens History filtered to Chat. |
| Recent row | `button.og-row`, `.og-row-main` (`.og-row-title`, `.og-row-meta`), status `st()`, cost `.og-mono.og-muted`, chevron `.og-chev` | One per Chat run chain: title, meta ("Today · 6 messages", "Today · waiting on you", "Mon · 11 messages"), status word (Working, Needs you, Finished), cost | `.is-new` (green 9% wash and arrive animation) for the chat just made | Click opens that conversation in the middle, in place (no navigation). How many rows: board shows 3, then 4; the cap is not drawn. Suggest the newest 5 and "All chats" for the rest. |
| Suggestion chips | `.og-chat-try` `.og-chip` x3 | Board: "Plan my week", "Summarise a document", "How do schedules work?" | | Click fills the chat box (today: `fillInstruction`, replaces an empty box or an earlier example, otherwise appends on a new line, `ChatStartPage.tsx:62-74`). In the board's demo a chip sends; the app does not: **keep today's fill-and-focus**. Copy: see section 6. |

### Thread (`.og-chat-thread`)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Header | `.og-chat-head`: ghost button "‹ Chats", `b` title, `.og-status` word, spacer, mono meta | Back link; chat title (run name); status (Working = `is-working`, Finished = `is-done`, others as the row's status); right: "Just now", "Just now · $0.03", or "Today · 6 messages · $0.04" | | "‹ Chats" returns to home (`motion-view`); the chat stays and appears in Recent chats (`Chat.back`). Cost: the run chain's `totalCostUsd`; never show an unknown cost as $0 (CLAUDE.md). |
| Feed | `.og-chat-scroll` (column-reverse, so it stays pinned to the newest) > `.og-feed` `aria-live="polite"` | The conversation, oldest at the top, pinned to the newest while the person has not scrolled up | | Keeps today's follow rules (`useTranscriptFollow`: releases when the user scrolls away; "conversation-jump" button returns to the end), "Load earlier" for older sessions, the chain's earlier sessions. |
| Your message | `.og-item.is-user` | Right-aligned bubble (`--accent-soft`), max 72% width (88% under 700 px) | | Rises in (`motion-enter-lg`). Images attached to a message stay visible as today. |
| Tool line | `.og-item.is-tool` (+ `.is-running`), `.og-ico` tile with a kind icon, `.og-item-tool` (`b` tool name, `span` target in mono), `.og-item-s` outcome right-aligned | "Read notes/week-49.md   38 lines". Running: `--working-soft` row, "Running" with a blinking dot, tile tinted. Done: the result in a few words. Failed: result in `--danger-text`, danger rim on the tile | | One line, 4 px under the line before. Icon by kind (SPEC 6a table). Selecting the row opens input and output: not drawn on the board; today's "Show output" / details stay (`TranscriptPanel.tsx:124-176`). Data: `tool_use` and `tool_result` entries humanised by `lib/transcriptRows`. |
| Thinking line | tool line with the "watch" (eye) icon, tool "Thinking", result "Running" | Shown while the model thinks, in the demo | | The app hides thinking unless "Show thinking" is on (`run-stage-show-thinking`, `LiveRunView.tsx:297`). **Not designed: keep the toggle**; show the "Thinking" line only when thinking is shown or when the runtime reports a thinking phase (not verified). |
| Assistant message | `.og-item.is-say`: 24 px avatar (initials), name `.og-item-who`, `.og-item-text` (14/22, max 64ch) | Name "Assistant" (the app's `ASSISTANT_REPLY_LABEL` / speaker name), the reply | `.is-streaming` adds a blinking caret after the text | Keep rendering through `Markdown.tsx` (the board shows plain text only). Streamed text never animates; the caret is the only moving part. Whether the runtime delivers partial text is not verified (section 11). |
| Follow-up chips | `.og-item.has-chips .og-item-chips` `.og-chip` x2 | "Add these as to-dos", "Make it shorter", "Save as a document", "Turn into to-dos", "Save to my notes folder", "Keep them here" | | **New**: there is no source for suggested follow-ups today. See section 5. |
| Result card | `.og-item.is-card .og-item-card`: `.og-status`, `b` title, muted meta, spacer, secondary button, primary button | "Saved · Release 0.1.9 · Document · 1 page   [Copy] [Open]" | | Maps to the file a chat produced: today a tool row with a "Show" link to the item in Files (`TranscriptPanel.tsx:237`). Build from the same data; Open = the Files item, Copy = copy its text. Not verified that every produced file has a size or page count. |
| Decision item | `.og-item.is-ask` (SPEC 6a) | "Needs you", the question or command, then Allow once / For session / Deny; after the answer one quiet line ("You allowed this once") | | **Not on the Chat board but required**: a Chat run raises permission, question, rule, MCP-install cards (CLAUDE.md "Chat asks"). They appear in the feed where they were asked, from the same card logic as `Inbox.md`, with the Chat wording of `lib/chatPermissions.ts`. Keep `DecisionTray` focus rules: a card never takes focus from the chat box. In the recent list such a chat shows "Needs you". |

### Chat box (`.og-composer`)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Box | `.og-composer` (radius xl, glass-strong, 12 px padding) | | `:focus-within` border colour `--accent-hover` | **Exactly one focus highlight**: the box border. The field inside draws no ring and no outline (SPEC 13.1; the real `textarea` currently sets `outline: none` and the card uses `:has(textarea:focus-visible)`, `styles/run.css:578`, `698`; both must collapse into `.og-composer:focus-within`). |
| Field | the board draws `.og-chat-in` (a `div role="textbox"`) with a placeholder `em` and a caret `i` | Placeholder "Ask anything, or describe a task" | `.is-empty` shows the placeholder | **Build with the existing `<textarea>` from `Composer`**, not a div: it keeps IME, paste, undo, drafts and `aria-describedby`. The caret `i` is the demo's fake caret: do not build. |
| Settings bar | `.og-setbar.is-up` (`role="group"`, `aria-label="Chat settings"`): three `.og-selwrap` selectors, spacer, `.og-kbd` "Ctrl Enter", button | Model, Permissions, Effort | menus open upward (`.is-up`) | See "Selectors". |
| Send / Stop | `.og-btn.is-primary` | "Send" while idle, "Stop" while the assistant works | disabled when the box is empty and idle (today: `Type a message to enable Send`, `Composer.tsx:323`) | Send = `sendMessage` / start. Stop = **Interrupt turn** (`runs.interrupt`: stops the reply, the session stays open), not End session. |
| Key hint | `.og-kbd` | "Ctrl Enter" | | The code sends on Enter and also on Ctrl+Enter (`Composer.tsx:309`); the hint line today says Enter. Flag: board says "Ctrl Enter". Build the true hint (Enter to send, Shift+Enter for a new line) in the same `.og-kbd` slot. |
| Attach | not on the board | "Attach images" (`IconButton`, paperclip) | | **Not designed: keep**, place at the left of the settings bar. Paste and drop stay. |

### Selectors (SPEC 13.1 "Selectors")

Each is `.og-sel`: label, bold current value, chevron. The menu `.og-pop` has `role="listbox"`, options `.og-opt` (name, one explanation line, tick on the current one), pops upward, near-opaque, closes on choice. Choosing applies at once; there is no Apply button.

| Selector | Board options (sample data) | Build from | Rules |
| --- | --- | --- | --- |
| **Model** | Opus 5.5 / Sonnet 5.5 / Haiku 5.5, each with a one-line note; footer "Applies from your next message." | The existing model picker: `ModelPickerList` (`runSettings/ModelPickerList.tsx`): bounded, searchable, grouped by connection, friendly label with the exact id as secondary text (CLAUDE.md). The board's three plain options are not enough. | **On the new-chat screen** there is no run: the choice is the start model for this chat (the StartModelControl pattern, `runSettings/StartModelControl.tsx`); default = App settings "Chat model" (`quickRunModel`). **In a live or ended chat**: `LiveModelSwitch`. CLAUDE.md rules, all kept: choosing a model applies it (no apply button); a reply in progress asks once before interrupting ("Interrupt the reply and switch model?" / "Interrupt and switch"); a provider or connection change needs explicit confirmation ("End session and select model"), then Send; open decisions and active reports block disruptive switching; ended selections say "Next message"; `run.model` owns the applied selection; failed operations keep the selection and the draft; **switching never sends**. The footer line is state-dependent (`live-model-pending`): idle "Choosing a model applies it now. Your draft stays unsent."; running "Choosing a model interrupts the current reply, after you confirm."; ended "Choosing a model saves it for your next message." The board's "Applies from your next message." fits only the new-chat and ended cases. |
| **Permissions** | Ask before risky actions / Ask before every change / Follow the rules | The modes a Chat run accepts: `runPermissionModeChoices` returns `default`, `dontAsk`, `plan` for a quick run (`src/shared/types.ts:4791-4797`), named by `permissionTitle` and described by `PERMISSION_MODE_TRADEOFF`: "Ask before risky actions", "Never ask", "Plan only". | The board's second and third options do not exist; its first option's note ("Edits go ahead") is wrong for Chat, where every edit and command asks (CLAUDE.md "Chat asks"). Code wins: build the three real modes with the real notes. Live: `LivePermissionMode` (`runs:setPermissionMode`): narrowing applies at once, a mode that asks less asks first (CLAUDE.md "the permission picker works the same way and still confirms a mode that asks less"), a refusal while replying offers "Interrupt and change". Replaces the "Let it make changes" switch (`chat-allow-edits`), which maps to `QuickRunInput.allowEdits`: see section 5. |
| **Effort** | Model default / Low / Medium / High / Max | `effortChoices(adapter)`, `EFFORT_LABEL`, `EFFORT_UNSET_LABEL` "Model default", `EFFORT_HELP` (`lib/runSettings.ts:17-28`) | Code has "Extra high" between High and Max for Claude; Codex offers only Low, Medium, High (`effortOptionsFor`, `src/shared/defaults.ts:352`). Code wins. On a live chat today Effort is read-only (`EffortReadOnly`, `LiveRunView.tsx:868`, and only for work runs): see section 5. |

## 4. Interactions

| Interaction | What happens | Status |
| --- | --- | --- |
| Open Chat (sidebar row `nav-assistant[data-id=quick]`, palette, Ctrl+Shift+N) | Greeting with recent chats. If a chat is open it stays open (the screen never switches); "New chat" returns to the greeting. | Exists (`openAssistant`), **Changed**: today it picks the run that needs the user, else the last viewed, else the newest open one, else the start page (`assistants-ui.md`). Keep that choice. |
| Click a recent chat | The conversation replaces the middle in place; header shows title, status, meta; the box does not move; the chat's own model, permission mode and effort show in the selectors. | Exists (opens a run via `openRun`); **Changed** (in place). |
| Click a suggestion chip | Fills the box and focuses it (caret at the end); text already typed is kept (a new line is added). | Exists (`ChatStartPage.tsx:62`). |
| Type, Enter | Sends. Shift+Enter is a new line. A held Enter, or one that began elsewhere, sends nothing (`enterDownElsewhere`, `enterHeldUntil`). | Exists (`Composer.tsx:309-314`). |
| Send on the new-chat screen | `startQuick({prompt, folder?, team, allowEdits, images?})`; the middle becomes the conversation, your message rises in (`motion-enter-lg`, `motion-view`). A rejection shows in the box and keeps the draft. | Exists; the selectors' values must also be sent: **New**, section 5. |
| Send in an open chat | `sendMessage`; an ended chat continues (a new message continues an ended session, `continueRun`). | Exists. |
| Stop | `interrupt()` for the current turn. | Exists (`useAppStore.ts:2182`); **Changed** (was "Interrupt turn" in the run actions). |
| End session | Not on the board. | **Not designed: keep**, see section 11. |
| "‹ Chats" | Back to the greeting; the list fades in with the new chat at the top (`motion-view`, `motion-enter`). | **New** (in-page). |
| Open a selector | The menu pops upward from the box (`motion-pop`); arrow keys move, Enter or click chooses, Esc closes and returns focus to the trigger. Only one menu open. | Exists in `Popover`; restyle. |
| Choose a model, permission mode, effort | See "Selectors". Never sends. | Exists for live model and permission; new for the start screen. |
| To-dos | Opens Chat's to-do page. | **Changed** (button, was tab). |
| All chats | Opens History for Chat. | **Changed** (link, was tab). |
| Decision card in the feed | Answered in place; focus never leaves a text field the user is in; a key held from an earlier answer cannot press it (`whenKeysReleased`, `focusIsFree`, `typingElsewhere`, `decisionFocus`). | Exists (`DecisionCard.tsx:171-200`). |
| Esc in the chat box | Not a send, not a stop. Not designed: keep today's behaviour. | |

## 5. New functionality

| Item | What the user gets | Work needed | Rule |
| --- | --- | --- | --- |
| Choose model, permissions and effort before the first message | The three selectors on the new-chat screen decide how this chat starts. | **Needs shared types, IPC and main work.** `QuickRunInput` has no model, effort or permission mode (`src/shared/types.ts:3397-3417`); `StartRunInput` has `modelSelection`, `effort`, `permissionMode` (lines 4722-4736, desktop only). Add the same optional fields to `QuickRunInput`, validate them in the desktop `runs:startQuick` handler (model must be a catalog entry on the connection; effort one of `effortOptionsFor(adapter)`; permission one of `runPermissionModeChoices` for a quick run), record them on `RunSummary`, and keep them for continuations. The desktop handler only; a socket or CLI client must be refused or narrowed as for `StartRunInput` (desktop-only fields). Until this lands the start-screen selectors can only show today's defaults (read-only) and the live ones work after the first message. | A change that can raise spend (a stronger model, a higher effort) needs the Reviewer (CLAUDE.md). `askBeforeStrongerModel` and caps still apply (`host/projectSaveGuard.ts`). Unknown cost is never shown as zero. Renderer only sees normalized `RunEvent`s. |
| Allow edits | Replaced by Permissions. Today `allowEdits` is the up-front declaration to the assistant ("edits allowed" or read-only start). | The Permissions selector does not cover it: modes change prompts, `allowEdits` changes what the assistant is told. Keep `allowEdits` and decide where it is set (open question 1). | Chat asks: every edit and command still raises a card whatever this says. |
| Effort on a live chat | The Effort selector works after the first message. | Today read-only for the root of a work run (`EffortReadOnly`) and the runtime has no switch call. Switching live effort needs a new `runs` channel, a main-owned `run.effort`, and a safe-boundary rule like the model switch. Otherwise the selector is a static chip after the first message. Open question 2. | Desktop-only channel; add to `DESKTOP_CHANNEL_MUTATES` (CLAUDE.md "UI overhaul runtime"); Reviewer. |
| Recent chats on the greeting | Title, "Today · N messages", status and cost per chat. | Renderer only for title, status, time, cost (`RunSummary`: `status`, `startedAt`, `endedAt`, `totalCostUsd`; Chat runs are `historyByProject['quick']` plus live runs). A message count is not a `RunSummary` field (not verified): use "Today · waiting on you" style meta without a count, or add a count to the summary. | |
| Follow-up chips under a reply | One-click next steps ("Add these as to-dos", "Make it shorter"). | No source exists. Options: the assistant proposes them through a harness tool (needs `harnessTools.ts`, prompt, `RunEvent` and shared type: runtime work), or the renderer offers a fixed pair per reply. **Not designed beyond the sample**: leave out until decided (open question 3). A chip fills the box; it never sends. | Switching and chips never send without the user's Send. |
| In-place conversation and "‹ Chats" | See section 4. | Renderer only (a Chat view that renders `TranscriptPanel` conversation variant inside `.og-chat-thread`, no `RunView`). | |
| Chat without canvas, tabs, side panel | The conversation is the only view. | Renderer only: a Chat run always uses the conversation layout (`runLayoutFor` already returns conversation for a single-agent run); `team: 'default'` runs, which today open on the canvas, need a decision (section 11). | |

## 6. Copy

Board strings. Code strings where they differ are listed; for existing labels the code wins unless SPEC.md renames them.

| Where | Board | Code today | Build |
| --- | --- | --- | --- |
| Greeting | "What can I help with?" | EmptyState-style title "Chat with an assistant" (`START_PAGE_COPY.quick`, `lib/assistants.ts:109`) | Board (a new element). |
| Greeting sentence | "One assistant. No folder, no team." | "Ask a question or hand over a task." | Board, **but** today's Team disclosure ("One assistant" / "Use the app's default team") and "Work in a folder instead" still exist (section 11); the sentence is true only while they are hidden. Open question 1. |
| Recent card | "Recent chats", "All chats" | none | Board. |
| Box placeholder | "Ask anything, or describe a task" | "Ask about OrgAI or describe the task" (`ChatStartPage.tsx:171`); in an open chat `ASSISTANT_REPLY_LABEL`; idle mode label "Your turn. Reply or ask a follow-up." (`ASSISTANT_IDLE_LABEL`, `lib/assistants.ts:15`) | Board for the new-chat box; keep the code strings for an open chat (`lib/assistants.ts`). |
| Selector labels | Model, Permissions, Effort | "Model:", "Permission", "Effort:" chips | Board. |
| Permission options | "Ask before risky actions", ... | `permissionTitle`: "Ask before risky actions", "Never ask", "Plan only" | Code (only the first matches). |
| Effort values | Model default, Low, Medium, High, Max | plus "Extra high" | Code. |
| Model menu footer | "Applies from your next message." | state-dependent lines (`live-model-pending`) | Code per state. |
| Send / Stop | Send, Stop | Start (new chat), Send, Stop is new | Board: "Send" on the new-chat screen too (today it says "Start"; SPEC.md shows none). Flag. |
| Back link | "‹ Chats" | none | Board. |
| New chat button | "New chat" | `newSessionLabel('quick')` "New chat" | Same. |
| To-dos | "To-dos" + count | tab "To-dos" | Same. |
| Statuses | Working, Needs you, Finished | run statuses and `RUN_KIND_LABELS` ("Chat") | Words from the shared status vocabulary used by Home and History. |
| Ended chat | not drawn | "This chat has ended." + "New chat" or Continue (`LiveRunView.tsx:1599`) | Code. |
| Result card buttons | Open, Copy | | Board. |
| Tool names | Read, To-dos, Search, Skill | `humanizeToolUse` labels | Code strings with the icon from SPEC 6a. |

All titles, costs, times, file names and model ids on the board are invented sample data.

## 7. Motion

From SPEC.md section 14.4 "Chat, Tools helper, Skills helper":

| What moves | How | Recipe |
| --- | --- | --- |
| Send | your message rises in; the middle becomes the conversation in place | `motion-enter-lg`, `motion-view` |
| Tool calls and reply | each line rises in as it arrives; streamed text itself never animates | `motion-enter at 80 ms` |
| Back to chats | the list fades in with the new chat at the top | `motion-view`, `motion-enter` |
| Selectors | pop upward from the chat box | `motion-pop` |

Also from section 6a: new feed items slide up 8 px over 240 ms (opacity not animated); the running tool row has a blinking 8 px dot; the streaming caret blinks (`og-blink`). Home content arrives with `og-arrive` (slow); a just-made chat row washes green with `og-arrive`. Reduced motion and Pause motion remove all of these (CSS 24 does so for the board's classes). Arrival rule kept from `TranscriptPanel`: only rows appended while the user follows the end arrive animated; bursts over 6, chain loads, run switches and the first paint never do. The board's "Motion playing" pill and scripted loop are demo-only.

## 8. Accessibility

- Feed: `aria-live="polite"` on `.og-feed` (on the board). Keep today's announcements ("New reply in the conversation", `tray-announce`). Streamed text must not announce word by word: announce on completion or in chunks (not verified how `TranscriptPanel` does it today).
- The chat box is a real labelled `textarea` (`aria-label`, `aria-describedby` for the hint), not the board's `div role="textbox"`.
- Settings bar: `role="group"` `aria-label="Chat settings"`. Each selector button has `aria-haspopup="listbox"` (board) and should add `aria-expanded`; each menu is a listbox with `role="option"` rows and a visible tick for the current one. Exact model ids stay in the accessible name (as `liveModelLabel` does). The live model chip keeps its aria-label ("Conversation model: ... (id)") and its status region `live-model-status`.
- Focus: opening a recent chat or sending moves focus to the box; "‹ Chats" and the selectors are normal tab stops; Esc closes a menu and returns focus to its trigger.
- One focus highlight: the box border; the textarea draws no ring. Other controls keep the standard ring.
- Status is word plus colour (Working, Finished), never colour alone; tool lines carry text, not just the icon.
- The Stop button changes label with the state; announce "Stopped" through the live region.
- Decision cards in the feed keep their `data-testid`s and the rule that they never take focus from the chat box.

## 9. Tests

| Script | What it drives | After this change |
| --- | --- | --- |
| `e2e/assistants.mjs` (the main one) | `assistant-start-quick`, `chat-folder-toggle`, `chat-folder-input`, `chat-summary`, `chat-allow-edits`, `chat-team`, `chat-model-change`, `chat-folder-error`, `assistant-start` (button), `run-conversation`, `run-stage-tabs`, `run-tab-conversation`, `run-layout-toggle`, `run-meta-*`, `run-save-as-project`, `conversation-transcript`, `tab-live`, `tab-history`, `history-*`, `projects-new-chat`, `empty-chat-now`; mock markers `[mock:chat-edit]`, `[mock:chat-mcp]` | **Rewrite** the start-page and tab checks; keep the decision and run checks. Update every selector listed. |
| `e2e/model-switch.mjs` | `live-model-change`, `live-model-picker`, `live-model-choice`, `live-model-search`, `live-model-confirm`, `live-model-interrupt-confirm`, `live-model-error`, `live-model-pending`, `live-model-status`, `composer` | Keep ids; the chip's position and wrapper change. Add a start-screen case (new). |
| `e2e/run-hold.mjs`, `e2e/run-start.mjs` | `live-model-change`, run settings row | Same ids; check they still find the chips in the new bar. |
| `e2e/todos.mjs`, `todos-edge.mjs` | Chat's `tab-todos`, to-do drafts into the Chat composer (`linkedStart`) | Replace the tab with the top bar button; keep the draft flow. |
| `e2e/self-help.mjs` | the Chat start seed ("How do I "), `assistant-start-quick`, `chat-example` | Keep the seed flow; adapt to chips. |
| `e2e/runs.mjs`, `menu.mjs`, `layout.mjs`, `home-checks.mjs`, `knowledge.mjs`, `outputs-pane.mjs`, `schedules.mjs`, `transcript-media.mjs`, `transcript-overlap.mjs`, `dashboard.mjs` | `nav-assistant` and `assistant-start-*` as an entry point | Update where they click Chat tabs or the start page's button. |
| `e2e/motion.mjs` | Motion recipes | Add the Chat surfaces (SPEC 14.5). |

Unit tests beside the modules: `lib/assistants` (`runLayoutFor`, `locationLabel`), `lib/liveModelSwitch.test.ts`, `lib/runSettings.test.ts`, `lib/chatPermissions`. Add tests for the recent-chat list builder and the start selectors' validation (main: `runManager.test.ts` for the new `QuickRunInput` fields).

## 10. Done when

- [ ] Layout matches the screenshots at 1440 px and 760 px, dark and light, in all seven states.
- [ ] Every element in section 3 is present; the project tabs, run strip, canvas and side panel are gone for Chat.
- [ ] Opening a recent chat or sending replaces the middle in place; "‹ Chats" returns; sidebar, top bar and chat box never move.
- [ ] Three selectors on every state; each opens upward; choosing applies at once; nothing is sent by choosing.
- [ ] The model switch obeys every rule in CLAUDE.md (interrupt question, handoff confirmation, ended = "Next message", failure keeps selection and draft).
- [ ] The box shows one focus highlight and no ring on the field.
- [ ] Send turns into Stop while the assistant works; Stop interrupts the turn.
- [ ] Tool calls show as one-line items with the SPEC 6a icons while they happen.
- [ ] Permission, question, rule, install and proposal decisions raised by a chat can still be answered in the feed.
- [ ] History, To-dos, New chat, Save as project, End session and Show thinking are reachable (section 11 places).
- [ ] `npm run typecheck`, `npm test`, `e2e/assistants.mjs`, `model-switch.mjs`, `todos*.mjs` pass with updated selectors.

## 11. Not designed or not verified

Not designed: keep today's behaviour, place in the nearest group.

- **End session** (stops the session and all its agents) and **Interrupt turn**: Stop covers only the second. Place End session in the thread header's right side as a ghost action next to the meta line.
- **Save as project** (ended chats with a folder; `run-save-as-project`, dialog `save-as-project-dialog`): place in the thread header for an ended chat, and keep the History row action.
- **Work in a folder instead** (`chat-folder-toggle`, `chat-folder-input`, Browse, Clear, "This folder is the project X" / `chat-open-project`, path check) and **Team** (One assistant / Use the app's default team, `chat-team`): not on the board and contradict "No folder, no team". Keep both as a quiet disclosure under the chat box on the new-chat screen only. A `team: 'default'` chat runs several agents and opens on the canvas today; the board has no such view. Owner decision.
- **Change in App settings** for the Chat model (`chat-model-change`) and the summary line (`chat-summary`: where, what, model via connection, "Counts toward your usage"): the Model selector replaces the link; keep the usage sentence somewhere quiet.
- **RunMeta** (folder or Scratch, "edits allowed", cost, elapsed), run stage tabs (Conversation, Plan, Usage, Files, Logs, `run-stage-tabs`), org retrospective (not offered for Chat), Run details popover. The header meta line shows only time and cost.
- **Show thinking** toggle and "Load earlier" row.
- The ended-chat line and "Continue" (`assistant-ended`, `assistant-new-session`).
- The decision tray's compact Details toggle and the receipt line after Always allow.
- Needs-you captions for Chat decisions ("Chat, scratch" / "Chat, <folder>", `decisionLocationLabel`) in the Needs you page.
- The Chat sidebar row's nested open sessions (the board's sidebar shows none for Chat).
- Mock markers used by e2e (`[mock:chat-edit]`, `[mock:chat-mcp]`, `[mock:todo]`).

Open questions for the owner:

1. Where do "Allow edits", the folder and the team choice live, or are they dropped?
2. A live Effort selector needs main work; accept a read-only chip until then?
3. Follow-up chips: where do they come from?
4. How many recent chats show before "All chats"?

Not verified: that `RunEvent`s carry partial assistant text (the streaming caret needs it); a message count per chat; that every produced file has a size for the result card; how `TranscriptPanel` announces new text; the History page's way to filter to Chat; screen-reader behaviour; macOS and Linux; the light theme beyond `../screens/Chat.light.jpg`.
