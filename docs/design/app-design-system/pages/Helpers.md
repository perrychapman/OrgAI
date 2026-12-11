# Tools helper and Skills helper (`ToolsHelper`, `SkillsHelper`)

> Two assistants that set up the library: the Tools helper finds, connects and tests tools and services; the Skills helper writes and improves skills. Each is the Chat screen with a strip of what exists above its recent sessions.

| | |
| --- | --- |
| Screens | `../screens/ToolsHelper.dark.jpg`, `../screens/SkillsHelper.dark.jpg`, `../screens/ToolsHelper.light.jpg`, `../screens/SkillsHelper.light.jpg`, states for each: `ToolsHelper.menu`, `.typing`, `.tools`, `.stream`, `.done`, `.back`, `.old` (and the same seven for `SkillsHelper`), all as `../screens/<Board>.<state>.dark.jpg` |
| Reference markup | `../reference/ToolsHelper.html`, `../reference/SkillsHelper.html` and `<Board>.<state>.html` |
| Generator | `../source/p-chat.mjs` (`chatPage` is shared; `TOOLS` at line 163, `SKILLS` at line 187; `strip` and `tile` at lines 132-134), `../source/p-pages.mjs:252-253` |
| Replaces | `components/assistants/InstructionStartPage.tsx`, `McpAssistantStartPage.tsx`, `SkillAssistantStartPage.tsx`, the helper branch of `views/LiveRunView.tsx` (`AssistantStart`, run workspace for virtual projects `harness` and `skills`), the project top bar and tab strip for them (`App.tsx:177-190`, `257-310`) |
| Build stream | P4 Chat and helpers, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![Tools helper, dark](../screens/ToolsHelper.dark.jpg)

![Skills helper, dark](../screens/SkillsHelper.dark.jpg)

Read `Chat.md` first. This file says what the helpers share with Chat and what differs. The seven states per helper are the same as Chat's (menu, typing, tools, stream, done, back, old); only the demo content differs.

## 1. What it replaces

**These pages replace the existing helper start pages and their project-style frame. Do not keep the old layout beside them.**

Today each helper is a virtual project shown like a project (`docs/design/assistants-ui.md`): `harness` (label "Tools helper" in the UI, `MCP assistant` in `VIRTUAL_PROJECT_LABELS`, `src/shared/types.ts:3374`; `ASSISTANT_NAMES` in `lib/assistants.ts:36-40` gives the UI names) and `skills` ("Skills helper"). Each has a top bar with the `h1` and tabs **Live** and **History** (no To-dos, no Team, no Settings), a start page (`InstructionStartPage`: heading and sentence from `START_PAGE_COPY`, one labelled textarea `assistant-instruction`, optional extras, the model line `assistant-model-line`, **Start** `assistant-start`), then, once started, the run strip with session tabs, the conversation, stage tabs and no side panel.

Removed: the top bar tabs, the run strip and session tabs, the form-style start page (`new-run` card with a button), `AssistantModelLine`, the canvas for these runs.

Kept as it is: `startLibraryAssist(instruction, allowBuild)` (`mcp.startAssist`, scope library) and `startSkillAssist({scope: 'library', instruction})` (`skills.startAssist`) in `store/useAppStore.ts:2073-2085`; `assistantSeed` handoffs ("Configure with AI" in Connectors > Custom servers opens the Tools helper with the instruction prefilled: `components/mcp/McpAssistDialog.tsx`, `McpLibrarySection.tsx`; `mcp-library-assist-banner`); the 2,000 character limit (`INSTRUCTION_MAX_CHARS`, `InstructionStartPage.tsx:13`); inline error "Could not start the assistant"; the sidebar rows `nav-assistant[data-id=harness|skills]` in the "Helpers" group; the proposal and install cards the helpers raise; `Org retrospective` not offered; project-scope helper sessions (Team > Catalog > Skills "Ask the Skill assistant", `skill-ask-assistant`; project MCP section) stay in their project's Live tab and are not part of this page.

## 2. Layout

Identical to Chat (`Chat.md` section 2): `.og-page.is-full.is-chat`, `.og-chat` with the middle (home or thread) and the fixed chat box, `.og-chat-col` max 780 px. Differences:

- The home column has one more block between the hero and the recent card: a **strip** (`.og-stack`, gap 8 px): a label row (`.og-label` + spacer + link "Manage") over `.og-auto` (`--min: 220px`, gap 8 px) of `.og-tile`s. Tools helper: "Connected" with two tiles; Skills helper: "Your skills" with three tiles.
- The top bar right side has no To-dos: `Replay demo` (demo only) and **New session**.
- The thread's back link reads "‹ Sessions"; the recent card is "Recent sessions" with the link "All sessions".

## 3. Elements

Everything in `Chat.md` section 3 applies (top bar, hero, recent card and rows, suggestion chips, thread header, feed items, chat box, send / stop, selectors). This section lists only what differs.

### Per helper

| Element | Tools helper | Skills helper |
| --- | --- | --- |
| `h1` and sidebar row | "Tools helper" (`ASSISTANT_NAMES.harness`), plug icon | "Skills helper" (`ASSISTANT_NAMES.skills`), sparkle icon |
| Greeting | "Which tool or service do you want to set up?" | "What should your agents know how to do?" |
| Sentence | "Connects tools and services your teams can use." | "Writes and improves skills your agents can use." |
| Placeholder | "Name a tool or service, or say what you need it for" | "Describe a skill, or name one to improve" |
| Suggestion chips | "GitHub", "Slack", "A database" | "Write release notes", "Review a pull request", "Improve an existing skill" |
| Strip label and link | "Connected", "Manage" | "Your skills", "Manage" |
| Strip tiles | `.og-tile`: name, one line ("Issues and pull requests · all projects"), status "Connected" (`st('done')`) | `.og-tile`: name, roles that use it ("Orchestrator, Writer"), a small button **Improve** |
| Recent card | "Recent sessions", "All sessions" | same |
| Back link, top bar button | "‹ Sessions", "New session" | same |
| Assistant name in the feed | "Tools helper", avatar "TH" | "Skills helper", avatar "SH" |
| Tool-line kinds in the demo | Search, plug (service), edit | read, skill (book-open), edit (Draft) |
| Result card (board) | "Connected · Slack · 6 tools · read only   [Allow posting] [Open]" | "Draft · Pull request review · Version 2 · used by Reviewer   [See changes] [Save skill]" |

### Strip data and actions

| Element | Source | Behaviour |
| --- | --- | --- |
| Connected tile (Tools) | The library's MCP servers and connectors with their status. Not verified which store holds them (`McpLibrarySection`, `connectors` store; project-level servers are `Project.mcpServers`, `store/useAppStore.ts:658`). Show at most two or three; the rest behind "Manage". Strings from a server (name, description) are untrusted: plain text. | A tile is not a button on the board. **Not designed**: keep it non-interactive, or open that server in Settings > Tools and services. |
| "Manage" link (Tools) | Settings > Tools and services (`SetTools` board). | `requestAppSettingsSection(...)` then `setView('appSettings')` (as `ChatStartPage.tsx:197-201` does today). |
| Skill tile (Skills) | The library's skills with the roles that use them. | |
| **Improve** button | Per skill. | **New**: fills the chat box with an instruction naming that skill ("Improve the Release notes skill") and focuses it; it does not start a session (starting spends; CLAUDE.md "an action that spends ... asks"). |
| "Manage" link (Skills) | Settings > Skills (`SetSkills` board, Team > Catalog > Skills). | Same call as above. |

### What the helpers share with Chat, with the helper-specific rule

| Part | Rule |
| --- | --- |
| Chat box, send / stop, focus highlight, suggestion chips (fill and focus, never send) | As Chat. The helper start box today is a plain `Textarea` where Enter is a new line and Ctrl/Cmd+Enter starts (`InstructionStartPage.tsx:95-100`); Chat's `Composer` sends on Enter. The board shows one chat box for both: unify on the `Composer` behaviour (Enter sends, Shift+Enter new line) and keep the 2,000 character limit and the inline error. Image attach: the helper start has none today; `Composer` offers it. Open question 1. |
| Model selector | Before the first message: the start model, default `AppSettings.mcpAssistModel` or `skillAssistModel` (`AssistantModelLine`, `lib/assistantModels.ts`). After: `LiveModelSwitch` (CLAUDE.md names Chat, setup, MCP, Skill and work runs). All model-switch rules apply. |
| Permissions selector | **Differs.** `runPermissionModeChoices` returns an empty list for any run that is not kind `work` (`src/shared/types.ts:4791-4792`): `mcp-assist` and `skill-assist` runs have no permission picker today (`LiveRunView.tsx:869` shows `LivePermissionMode` only through that list). The Tools helper with "Let it build a server" runs in `default` mode (every edit and command asks). So on a helper the selector cannot offer a choice. Show the real mode as a static chip with the same look (`run-chip--static` pattern), until the owner decides (open question 2). |
| Effort selector | **Differs.** `liveEffort` / `EffortReadOnly` apply to work runs only (`LiveRunView.tsx:868`). `McpAssistInput` and `SkillAssistInput` have no effort field (`src/shared/types.ts:1892`, `3490`). Same as Chat's section 5, plus the helper start inputs need the field. |
| Decisions in the feed | Permission cards when a build session edits or runs commands (`maxScope` 'session'); `ProposalCard` for `propose_mcp_servers` (MCP proposal: Approve, Request changes, Not now, Skip) and the skills proposal (`proposal-skill-item`, "Show instructions", Approve / Revise); `McpInstallCard` (`mcp-install-approve`, `mcp-install-deny`). They appear in the feed as decision items (SPEC 6a). |

## 4. Interactions

As `Chat.md` section 4, with these changes:

| Interaction | Difference |
| --- | --- |
| Start | `startLibraryAssist(instruction, allowBuild)` or `startSkillAssist({scope: 'library', instruction})`; the instruction is trimmed; empty is refused (`!text.trim()`); a rejection shows the inline "Could not start the assistant" banner (role alert) with the error, draft kept (`cleanIpcError`). Exists. |
| Seeded entry | An `assistantSeed` fills the box once and is cleared (`InstructionStartPage.tsx:43-47`); an existing draft is kept. Exists. |
| New session | `openAssistant(id)`: the greeting. Label `newSessionLabel` ("New session", "New chat" for Chat). |
| All sessions | History filtered to this helper's runs. |
| Open a recent session | In place, as Chat. |
| Improve (Skills) | Fills the box; never starts. **New**, renderer only. |
| Manage | Opens the matching Settings section. Exists as navigation. |
| To-dos | None: helpers have no to-do list (To-dos are stored projects and Chat, `todoScopeFor`; never the MCP or Skill assistants, `App.tsx:172`). |
| Build option | "Let it build a server in its workspace, in OrgAI's data folder" with the hint "It asks before every command and edit." (`mcp-allow-build`, `McpAssistantStartPage.tsx`): **Not designed**, keep, see section 11. |

## 5. New functionality

| Item | Work | Rule |
| --- | --- | --- |
| Model, permissions, effort chosen before the first message | Needs shared types and main work: add optional fields to `McpAssistInput` and `SkillAssistInput` (and for Chat, `QuickRunInput`: `Chat.md` section 5). Desktop handlers only. Until then the start-screen selectors show the settings default. | A change that can raise spend needs the Reviewer; desktop-only fields; unknown cost never shown as zero. |
| The strip | Renderer only if the library servers and skills are already in the store; otherwise an IPC read. Not verified. | Untrusted text (server names and descriptions, skill names, imported agent and skill text) is plain text. |
| Improve button | Renderer only. | Never starts a run. |
| Result cards in the feed ("Connected", "Draft") | Use the real proposal and install cards (above); the board's "Save skill" / "Allow posting" / "Limit to a project" are sample actions that do not exist as such. "Allow posting" and "Limit to a project" would be new tool-permission actions: not designed, not built from this spec. | A proposal approval writes configuration: it stays an explicit button; `ProposalCard` rules unchanged. |
| In-place conversation, back link | As Chat. | |

## 6. Copy

Per-helper strings are in section 3 (all from the board; they replace `START_PAGE_COPY` titles "Set up tools and services" / "Write and improve skills" and descriptions, which are the code's today). The board's copy is used for the new greeting and sentence because the old page had a different structure; the old strings are named here so the owner can choose. The old labels "What should agents be able to do?" (Tools) and "What should your agents get better at?" (Skills) and the old placeholders ("Connect GitHub and a Postgres database...", "Review our skills and write one for the release checklist...") disappear with the textarea form: flag. Model menu footer, selector names, "Send" / "Stop" follow `Chat.md` section 6. The button is "Send"; today's helper start button is "Start" (`assistant-start`).

Sample data on the boards (GitHub, Filesystem, Slack, Release notes, Pull request review, session titles, costs, tool counts) is invented.

## 7. Motion

As `Chat.md` section 7 (SPEC.md 14.4 treats the three pages together): send, tool calls and reply, back to sessions, selectors. The strip and tiles arrive with the home column (`og-arrive`). No extra cues.

## 8. Accessibility

As `Chat.md` section 8, plus: the strip is a labelled group ("Connected" / "Your skills"); the Improve button names its skill (`aria-label="Improve Release notes"`); status in a tile is text ("Connected"), not colour alone; the static Permissions and Effort chips (if built) carry an accessible name that says why they cannot change ("Permissions: Ask before risky actions, set for this session").

## 9. Tests

| Script | Drives | After this change |
| --- | --- | --- |
| `e2e/assistants.mjs` | `assistant-start-harness`, `assistant-start-skills`, `assistant-instruction`, `assistant-start`, `assistant-model-line`, `mcp-allow-build`, `skill-assist-model-row-select`, `skill-ask-assistant`, `mcp-install-card`, `mcp-install-approve`, `proposal-skill-item`, `proposal-next-skills` | Rewrite the start-page checks for the new box; keep the proposal and install checks. `assistant-instruction` and `assistant-start` ids move to the chat field and Send button, or the script is changed in the same change. |
| `e2e/model-switch.mjs` | live model chip for MCP and Skill runs | Keep ids. |
| `e2e/proposals.mjs`, `e2e/connectors.mjs`, `e2e/skills.mjs`, `e2e/self-help.mjs` | helper entry points and proposal cards (confirm per script with a grep for `nav-assistant` and `assistant-start`) | Update clicks on the old start page. |
| `e2e/motion.mjs` | | Add the helper surfaces. |

Unit tests: `lib/assistants`, `lib/assistantModels`.

## 10. Done when

- [ ] Both pages match their screenshots at 1440 px and 760 px (dark and light).
- [ ] Strip, recent sessions, chat box, selectors and the seven states work as for Chat.
- [ ] No project tabs, session tabs, canvas, side panel or form-style start page remain.
- [ ] Start, seed, error and 2,000 character limit behave as before.
- [ ] Proposal and install cards can be answered in the feed; the build switch and its hint are reachable.
- [ ] Selectors: model switch rules intact; permission and effort follow the decision in section 11.
- [ ] Tests listed above pass with updated selectors.

## 11. Not designed or not verified

Not designed: keep today's behaviour, place in the nearest group.

- **"Let it build a server" switch** (`mcp-allow-build`) and its hint: place as a small disclosure under the chat box on the Tools helper's new-session screen only.
- **Model line** (`assistant-model-line`, with the "Change in App settings" route to Defaults > Assistants): replaced by the Model selector; keep the way to change the default somewhere quiet (the Model menu's footer link).
- Project-scope helper sessions, `mcp-library-assist-banner` (links to the Tools helper while a run is live), Settings > Defaults > Assistants rows.
- History for helpers (Live and History only today): "All sessions" link; the History page must filter to the helper.
- End session, Interrupt turn, Save as project does not apply (not offered for helper runs), RunMeta, stage tabs, "Show thinking": as Chat's section 11.
- Permissions and Effort for helper runs (above).

Open questions for the owner:

1. One chat box for helpers: Enter sends (like Chat) and images can be attached, or keep Ctrl+Enter and no images.
2. Permissions and Effort on a helper: static chips (recommended), or hide them for the helpers.
3. Which strings win for the greetings: the board's or `START_PAGE_COPY`.

Not verified: the data source and limit for the "Connected" and "Your skills" strips; that the helper start inputs can take model, permission and effort without runtime work; the History page's filter by helper; screen-reader behaviour.
