# Project settings (`PsBasics`, `PsModels`, `PsPermissions`, `PsLimits`, `PsRuns`, `PsBranches`)

> The Settings tab of a project: project settings only, in six panes, every setting the code has at commit `7d48c13e`.

| | |
| --- | --- |
| Screens | `../screens/PsBasics.dark.jpg`, `../screens/PsBasics.light.jpg`, `../screens/PsModels.dark.jpg`, `../screens/PsModels.light.jpg`, `../screens/PsPermissions.dark.jpg`, `../screens/PsPermissions.light.jpg`, `../screens/PsLimits.dark.jpg`, `../screens/PsLimits.light.jpg`, `../screens/PsRuns.dark.jpg`, `../screens/PsRuns.light.jpg`, `../screens/PsBranches.dark.jpg`, `../screens/PsBranches.light.jpg`. No state screens. |
| Reference markup | `../reference/PsBasics.html`, `../reference/PsModels.html`, `../reference/PsPermissions.html`, `../reference/PsLimits.html`, `../reference/PsRuns.html`, `../reference/PsBranches.html` |
| Generator | `../source/p-settings.mjs` (lines 120 to 255: `PNAV`, `ppane`, `PS_BASICS` … `PS_BRANCHES`), `../source/p-motion.mjs` (the `Ps*` cues), `../source/site.mjs` (`setting`, `settings`, `card`, `seg`, `sw`) |
| Replaces | `src/renderer/src/views/SettingsView.tsx:1-16`; the project half of `views/AppSettingsView.tsx:220-239,452-494`; `components/settings/ProjectSettingsPanes.tsx:57-77`; `components/settings/{GeneralSection,EngagementPlanSection,ContextNotesSection,PermissionsSection,PermissionModeCards,FolderTrustSection,AllowedDirectoriesSection,ReferenceDirectoriesSection,LimitsSection,StaffingSettings,WorkCopiesSection,BranchRulesSection,MaintenanceSection,SettingsAdvanced}.tsx` (re-laid out into six panes); `components/limits/MonthSpend.tsx`; `components/connections/ProjectConnection.tsx`; `components/PermissionRulesPanel.tsx`; `lib/settingsMenu.ts:28-38` (`projectMenuPanes`); `src/shared/view/atlas.ts:205-259` (pane and section ids) |
| Build stream | F8 Settings frame, then P15 Project settings, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![Project settings, Basics, dark](../screens/PsBasics.dark.jpg)

## 1. What it replaces

**This page replaces the project half of today's Settings view. Do not keep the old layout, classes or components beside it.** The old `.settings-layout`, `.settings-nav`, `.settings-card`, `.settings-section`, `.settings-pane-head`, `SettingsAdvanced` disclosures, `.perm-summary-body`, `.month-spend`, `.pconn-*`, `.maint-*` and `.danger-zone` styles and components go as each pane lands (SPEC section 8 lists the card, chip and button classes to delete). The page uses `.og-card`, `.og-setting`, `.og-row`, `.og-tile`, `.og-seg`, `.og-switch`, `.og-select`, `.og-input` from `../orgai.css`.

What is in the app today (`7d48c13e`):

- `views/SettingsView.tsx:1-16` renders `AppSettingsView` with a `project` prop. `AppSettingsView.tsx:452-457` builds two nav groups: an **App** group (General, Appearance, AI providers, Tools and services, Skills, Templates, About and updates) and a group headed `Project: <name>` or `Engagement: <name>` with four panes from `projectMenuPanes` (`lib/settingsMenu.ts:28-38`): Basics (`general`), Permissions, Spending limits (`limits`), Branches or Maintenance (`maintenance`). Picking an App entry shows that App pane inside the project tab.
- `ProjectSettingsPanes.tsx:57-77` maps the four panes to sections. Pane `general` = Basics + Engagement plan + Context notes + `RemapNotices` + Connection (`ProjectConnection`). `permissions` = mode cards, folder trust, a "Rules and folders you allowed" disclosure holding reference folders, allowed folders and saved rules, then an **Advanced settings** disclosure (Runs: messaging, max continues, Team assistant, and the Keep-going switch only when it is already off). `limits` = month spend, Limits card (incl. app-wide "Warn me at"), "How big a run can get" (incl. Ask before a stronger model), then an **Advanced settings** disclosure (Run staffing, Plan guard, Runs to keep). `maintenance` = work copies, branch rules, report branches, org chart row, danger zone.
- Saves: every field edit goes `updateProject` then `debouncedSave` (`store/useAppStore.ts:658-681`, `projects.save` over IPC, topbar `SaveIndicator`, `App.tsx:301`); some fields save at once through `saveProjectNow` (`useAppStore.ts:1344`).

**Kept as it is (behaviour, not layout):** the whole-project save path (`projects:save`, see section 5 "Guards"), the store slice `projectSettingsPane` (`useAppStore.ts:356,2056`), deep links (`lib/openProjectSettings.ts`, `lib/settingsTarget.ts`, `requestProjectSettingsSection`, `PROJECT_SECTION_EVENT`), every `data-testid` in section 9, every IPC call named in section 3, every confirm dialog.

**Design facts (SPEC 6f):** project settings show project settings only. The "App" group is gone from this tab; `AppSettingsView` no longer builds it when a project is passed. App values a project pane mentions are plain facts with a link to the app pane (AI providers, model prices, "Warn me at"). Every group is a card of setting rows: label, at most one line of hint, one control. The "Advanced settings" disclosures are gone; what they held sits in the pane it belongs to. There is no "Delete project" here (it is on Home).

## 2. Layout

Project page frame (`../SPEC.md` section 2): sidebar, top bar (`.og-top`: Back/Forward, project name, kind chip, tabs Home · Live · History · Files · To-dos · Team · Settings, "Needs you · N" chip), context row (`.og-ctx`), then `.og-page` with one `.og-g` row of **3 + 9**.

| Region | Classes | Content |
| --- | --- | --- |
| Top bar | `.og-top`, `.og-tabs` | The project tab strip with **Settings** active (engagements also show Knowledge). No "Project settings" button (SPEC 9 item 6; today `App.tsx:303-305`). Owned by the shell spec; this page only needs the Settings tab to be the active tab. |
| Context row | `.og-ctx`, `.og-search` | Left: one sentence per pane (section 6). Then the search field "Search project settings" (28 px). Right: nothing; no buttons. |
| Nav card (3) | `.og-card.og-setnav.og-nav` | `.og-nav-label` = the project's name, then six links: Basics, Models, Permissions, Spending limits, Runs, Branches. One group only. For an engagement the last pane reads **Maintenance** (`lib/settingsMenu.ts:36`). |
| Pane (9) | `.og-stack` with `gap: 16px` | The active pane's cards. Only the active pane renders. |

- The nav card is one `.og-card`, `.og-setnav`: a column above 760 px; at 760 px and below (`orgai.css` line 285, inside the 760 px block) it becomes a row that scrolls sideways. Grid breakpoints: 1100 px spans of 3 become 6 and 9 becomes 12; 760 px one column (SPEC 2).
- Scroll: `.og-main` is the one page scroller; neither the nav card nor the pane scrolls on its own. The nav card does not stick (the boards do not show it sticky). Not designed: keep today's behaviour if the old nav was sticky (`styles` for `.settings-nav`; unverified).
- Boards are 1440 px wide; heights 876 (Basics), 1120 (Models), 1363 (Permissions), 850 (Limits), 1083 (Runs), 1204 (Branches).
- **Pane ids.** Today: `general`, `permissions`, `limits`, `maintenance` (`atlas.ts:205-210`). New: `general` (label Basics), `models`, `permissions`, `limits`, `runs`, `maintenance` (label Branches, or Maintenance on an engagement). Keep `general` and `maintenance` as ids so stored `projectSettingsPane` values and deep links keep working; add `models` and `runs`. The tab test id stays `settings-tab-project-<id>` (`SettingsNav.tsx:83`).

## 3. Elements

### 3.0 Frame

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Pane sentence | `.og-ctx` text | Basics "What this project is and where it lives." · Models "Which provider and models this project’s roles run on." · Permissions "When the team asks, and what it may touch." · Spending limits "A run pauses and asks you when it reaches a limit." · Runs "How big a run can get and how it keeps going." · Branches "How changes reach your code." | Engagement Maintenance: "What OrgAI keeps, and how to clear it." (today's text, `lib/settingsMenu.ts:36`; not drawn) | Replaces `.settings-pane-head` (`SettingsPage.tsx:69-78`: scope caption, `h2`, sub line). |
| Search | `.og-search`, `.og-input` | Placeholder "Search project settings", `aria-label` the same | Empty / typing | **New on this tab.** Today the embedded tab has no search (`AppSettingsView.tsx:462-468` draws `SettingsSearch` only when not embedded). The board draws only the field. Behaviour is Not designed: reuse `SettingsSearch` / `lib/settingsSearch.ts` (`searchSettings`, project hits only: `kind: 'project'`, `go()` at `SettingsSearch.tsx:12-24`) so a hit sets `projectSettingsPane` and calls `requestProjectSettingsSection`. Open question 3. |
| "Saved" | `.og-saved` | Text "Saved" beside the search | hidden, `motion-enter`, `motion-exit` after 2 s (`p-motion.mjs:36-37`) | Today's `SaveIndicator` (Saving… then Saved) is in the project top bar (`App.tsx:301`). The top bar is "no buttons"; the board puts "Saved" in the context row. Drive it from the same `saveStatus` (`setSaveStatus`, `useAppStore.ts:659`); keep "Saving…" and the error state (Not designed: keep `SaveIndicator` wording). |
| Nav card | `.og-card.og-setnav.og-nav` | `.og-nav-label` name; six links | `is-active` on the open pane | Keep `role="tablist"` (vertical) and `role="tab"` with `aria-selected`, `aria-controls`, arrow-key roving and the `settings-tab-project-<id>` test id (`SettingsNav.tsx:47-83`); the board draws plain links, the build keeps the tab semantics because e2e drives `getByRole('tab', { name, exact: true })`. Tab names must stay exactly Basics, Models, Permissions, Spending limits, Runs, Branches (Maintenance). Heading today reads `Project: <name>` / `Engagement: <name>` (`AppSettingsView.tsx:453`); the board shows the bare name: **differs, board wins** (SPEC 6f "one group named after the project"). |

### 3.1 Pane Basics (`PsBasics`)

![Basics](../screens/PsBasics.dark.jpg)

Context sentence: "What this project is and where it lives." Today's pane id `general`. Replaces `GeneralSection.tsx`, `EngagementPlanSection.tsx`, `ContextNotesSection.tsx`.

Rendering rule for all tags drawn as `.og-cond` on the boards ("Engagement only", "Development builds", "Subscription plans"): the boards draw every row so the design shows it all. In the build the group or row appears only when its condition holds, as today. Whether the dashed tag is also drawn on a row that does show is open question 5.

**Card "Basics"** (`og-card`, `og-setting` rows)

| Setting (type field) | Code today | Board | Control and rules |
| --- | --- | --- | --- |
| Kind (`kind`, read only) | `GeneralSection.tsx:94` line "Kind: Code project" / "Kind: Engagement" (`projectKindLine`, `lib/settingsCopy` re-export of `shared/view/settingsCopy.ts:143`), `data-testid="project-kind-line"`, `data-kind` | Row "Kind", value text "Code project" at the right | Plain text, no control. Keep both test id and `data-kind`. Values "Code project" / "Engagement". |
| Name (`name`) | `GeneralSection.tsx:98`, `Input aria-label="Name"`, saves through `patch` (debounced) | "Name", input | Text input. |
| Who or what it is for (`client`) | `GeneralSection.tsx:104`, `ClientField`, `data-testid` `project-client-input`, `project-client-error`, `project-client-note` | "Who or what it is for" + tag Engagement only, input | Engagements only. `maxLength` 120 (`PROJECT_CLIENT_MAX_CHARS`). Saves on blur at once with `saveProjectNow` and shows what main kept ("OrgAI kept: …" / "OrgAI could not keep that name (hidden characters)."). Keep. The board's placeholder text "Birch Street Clinic" is sample data; no placeholder today. |
| Working directory (`path`) | `GeneralSection.tsx:110`, `<code data-testid="project-path" title={path}>` and button **Change folder** (`projects.pickDirectory`, then `patch({ path })`) | Row label, hint = the path, button "Change folder" | The path is shown as the row hint (`~/…` is sample; show the real path, full path in `title`). Keep `data-testid="project-path"` on the path element. Never typed; no text field (`permissions.mjs` asserts no `input[aria-label="Working directory"]`). |
| Project brief (`brief`) | `GeneralSection.tsx:129`, `Textarea aria-label="Project brief" rows={4}` | Row, hint "Added to every role’s prompt.", textarea | Code string uses a straight apostrophe; the board a curly one (typography only). |

**Card "Engagement plan"** + tag Engagement only (`EngagementPlanSection.tsx:161`, `data-testid="engagement-plan-section"`, section id `settings-section-engagement-plan`). Not a Project field: the text is `ENGAGEMENT.md` read and written through `engagement.document` / `engagement.updateDocument` (`expectedUpdatedAt`), pushes via `onEngagementChanged`.

| Row | Board | Code today |
| --- | --- | --- |
| Plan (a plan exists) | label "Plan", hint "Agents read it at the start of every run. Last revised 10 Dec.", buttons **Edit**, **Review in the setup interview** | Today shows the plan as rendered Markdown in a capped region (`engagement-plan-view`, `role=region`, `tabIndex 0`), the line `engagement-plan-revised` (`planRevisedLine`), then the two buttons (`engagement-plan-edit`, `engagement-plan-review`). The board drops the Markdown view: **Not designed: keep the plan view, place it under the Plan row inside this card.** Description "Agents read it at the start of every run." is the card description today. |
| No plan yet | label "No plan yet", hint "Shown instead when there is none.", buttons **Start the setup interview**, **Write it yourself** | Shown **instead of** the Plan row, never both. Today: text "No plan yet." (`engagement-plan-empty`), primary **Start the setup interview** (`engagement-plan-interview`) and **Write it yourself** (`engagement-plan-write`). The hint "Shown instead when there is none." is a board annotation; do not print it. Use hint text "Agents read it at the start of every run." or none (open question 5). |
| Edit mode | Not drawn | Not designed: keep. Editor `Textarea rows=10` (`engagement-plan-editor`), counter "N of 16,000 characters" / "Too long: …" (`ENGAGEMENT_DOCUMENT_MAX_CHARS`), **Cancel**, **Save plan** (`engagement-plan-save`); stale banner "The plan changed while you were editing." with **Copy my text** and **Load the new plan**; confirms "Discard your changes to the plan?", "Replace your text with the new plan?", "Review replaces your edits"; status line `engagement-plan-status` "Plan saved."; busy line "The setup interview is proposing a plan." (`engagement-plan-busy`; the Edit, Review and Start buttons are inert while a setup run is live: `setupBlocksPlan`); error banners "Could not read the plan" with **Retry**, "Could not start the setup interview". The editor takes the full card width; keep its focus handling (`focusLater`). |

Both interview buttons call `startSetup(prompt)` then `setView('run')` (`EngagementPlanSection.tsx:131-138`); Review sends the prompt "Review the engagement plan with me and propose changes."

**Card "Context notes"** + tag Engagement only (`ContextNotesSection.tsx:62`, `data-testid="context-notes-section"`, id `settings-section-context-notes`)

| Row | Board | Code today |
| --- | --- | --- |
| Add known items to what agents receive (`knowledgeAutoContext`) | switch, hint "Adds a short note when a message names an item you added." | `Switch` `data-testid="knowledge-auto-context"`, saves at once with `saveProjectNow` (off writes `false`, on removes the field). Hint today: "Adds a short note, costing a few tokens, when a message or brief names an item you added." Error `knowledge-auto-context-error`. Differs (shortened): the cost clause is cut; keep the board text. |
| "11 items in Knowledge" | label is the live summary, hint "No passwords or keys.", button **Open Knowledge** | `knowledge-summary` text ("5 items (1 person, 4 systems), 2 notes, 6 facts", "Nothing recorded yet", "Looking…", "Could not read what the team recorded"), button `knowledge-open` calling `openKnowledgeItem({ projectId })`. Hint "No passwords or keys." is the section description today ("Background agents look up and write. No passwords or keys."). |

Moved out of this pane: `RemapNotices` (`ProjectSettingsPanes.tsx:73`) and `ProjectConnection` go to **Models**. The model-change notice stack is Not designed: keep it at the top of Models (3.2).

**Interactions (Basics).** Name, brief: type, debounced save (**Exists**, `ProjectSettingsPanes.tsx:58-59`). Client: type (debounced), blur (save now). Change folder: `projects.pickDirectory`. Plan buttons: see table. Open Knowledge: store action. Deep links `settings-section-engagement-plan` and `settings-section-context-notes` (`useEngagementSectionTarget`, `ProjectSettingsPanes.tsx:21-45`) scroll to the card and focus its heading (`h3`): keep; the board's card title is an `h2` inside `.og-card-h`, so focus the title element and set `tabindex="-1"`.

**Copy (Basics).** Card titles "Basics", "Engagement plan", "Context notes". Row labels and buttons as in the tables. Board vs code: "Kind" is a row (code: the line "Kind: Code project"); working directory path moves into the hint.

**Tests (Basics).** `e2e/engagement.mjs` (project-client, project-client-input, many), `e2e/engagement2.mjs` (engagement-plan-*), `e2e/home-checks.mjs` (engagement-plan-section), `e2e/knowledge-run.mjs` (knowledge-auto-context), `e2e/permissions.mjs` ~line 497 (`project-path` title; General tab-stop count `<= 4`, which no longer holds: Basics shows every control), `e2e/knowledge.mjs`, `e2e/usage-app.mjs`, `e2e/context-menus.mjs`, `e2e/seed-review.mjs` (project-client). Keep all ids; update only the pane routing (Basics tab still `getByRole('tab', { name: 'Basics', exact: true })`).

### 3.2 Pane Models (`PsModels`)

![Models](../screens/PsModels.dark.jpg)

Context sentence: "Which provider and models this project’s roles run on." New pane id `models`. It takes `ProjectConnection.tsx`, the Role models list, the staffing settings and the mock adapter row, and nothing else. Section id `settings-section-connection` (used by `e2e/project-connection.mjs:139,168`; atlas `PROJECT_SETTINGS_SECTIONS.connection`) now maps to `models` in `PROJECT_SECTION_PANE` (`atlas.ts:245`).

**Card "Default connection for roles"** (`ProjectConnection.tsx`; right-aligned `.og-link` "AI providers")

| Element | Board | Code today |
| --- | --- | --- |
| Radio list (`provider.connection`) | three `.og-row` radios (`og-check`), row title name, meta "Subscription · 4 models", status mark "Connected" / "Not connected"; selected row `is-selected` | `fieldset.pconn-list` `data-testid="project-connection"`; each `label` `data-testid="project-connection-option"` with `data-id`, `data-state`, radio, brand mark, name (`connectionLabel`: "Anthropic", "OpenAI", the proxy's name), kind badge (`connectionKindLabel`), `ConnectionStatusBadge`, model count ("N models"), and for a not-connected option the line "Not connected. Connect it in Settings > AI providers." (`project-connection-why`). Disabled when not connected and not the current one (`ProjectConnection.tsx:284`), and the whole list is disabled while the mock adapter is locked (`locked`, line 244). More than 5 connections scroll inside the list (`PCONN_LIST_ROWS`). **Differs:** board names "Claude", "OpenAI Codex", "LiteLLM proxy" and the meta words "Subscription" / "API key" / "Proxy"; code names "Anthropic", "OpenAI", the proxy name and a kind badge. SPEC 13.2 (AI providers) names Claude and OpenAI Codex but lists no rename for this list; **the code's labels win until the AI providers page spec settles one set** (open question 6). |
| Foot (shown only after a different radio is picked) | text "A role can use another connection. Changing this remaps every role’s model; you review the changes first." with **Cancel** (ghost) and **Review changes** (primary) | `pconn-foot` shows only when `pending` is set: **Review changes** (disabled with title "Choose a model for the orchestrator first" when a proxy has no root model) and **Cancel**. The sentence is the board's hint, shown at rest in the board; show it as the card's one hint line when a pick is pending, or at rest (open question 5). |
| Review changes | opens a confirm | `RemapPreviewDialog` (`testid remap-preview`, title "Apply this mapping?", buttons **Cancel** (focused) and **Apply and update roles**): lists roles that change models, "Not changed (each runs on its own connection)", the per-tier mapping `remap-mapping` and routes, "You can undo after applying.". Apply calls `projects.remapModels({ projectId, connection })`, `replaceProject`, `pushRemapNotice`. **A change of connection can raise spend; it keeps this dialog.** |
| One-line variant | not drawn | When one connection is connected and the project is on it (`simple`, line 137) the card is one line "Default connection for roles: <name and auth>." with a link "App settings > AI providers", plus `project-connection-roles-line` and bridged note. Not designed: keep as the card's compact state (a card with one `.og-row` and the link). |
| Banners | not drawn | Not designed: keep as `.og-banner`-style notices inside the card: load error "Could not load connections" with Retry; "<name> is not connected. Connect it to run this project." / "This project's connection was removed. Choose another one below." with **Open AI providers**; start refusal `project-start-refusal`; proxy family notice `proxy-family-notice` and the row "Orchestrator model family" with a badge. |
| "AI providers" link | `.og-link` in the card header | Today "App settings > AI providers" (`openConnections`: `requestAppSettingsSection(connections)` then `setView('appSettings')`). Keep the call; label **AI providers** per the board. |

**Card "Role models"** (count 4; right link "Edit on Team")

| Element | Board | Code today |
| --- | --- | --- |
| Role rows | avatar with initials, role name, meta "Claude · Advanced", mono model id; Researcher "OpenAI Codex · Fast (pinned)" | `details.role-models` (`data-testid="role-models"`, collapsed) with, per role, name, connection (`role-model-connection`: "Runs on <connection> (own)" when pinned), tier label from `MODEL_TIER_OPTIONS` (Top, Deep, Everyday, Fast) or "Inherit"/"Custom", model id or "its parent's model". **Differs:** the board says "Advanced", "Standard", "Fast" (the plain tier words from `lib/tierWords.ts` / `levelOptions`) where the code says Top / Deep / Everyday. Use the plain words (SPEC 6e Team uses them); flag in the PR. Read only; always open (no disclosure). |
| Summary lines | not drawn | `project-connection-roles-line` ("N roles use X by default · M run on their own connections") and `project-connection-bridged-note` (`BRIDGED_NOTE`, `lib/roleConnection.ts:140`). Not designed: keep as the card's hint. |
| "Edit on Team" | link | **New:** go to the project's Team tab (`setView('team')` or the shell route). No such link today. Renderer only. |
| Model prices link | not drawn | Today `model-prices-link`: "Model prices are set in App settings." + **Open model prices** (`requestModelPrice()`, `setView('appSettings')`). SPEC 6f says model prices stay a plain link. **Not designed: keep, place it as a plain fact line under Role models.** |

**Card "Run staffing"** (`StaffingSettings.tsx`, id `settings-section-staffing`)

| Setting (field) | Control | Code today / differences |
| --- | --- | --- |
| Staffing (`staffing`: `auto` default, `fixed`) | `.og-seg` "Automatic" · "Always as configured"; hint "Automatic picks the model and effort for each step." | `SegmentedControl`, `data-testid="project-staffing"`. Hint today is per value: auto "Tier and effort picked per task, never above the role's ceiling." / fixed "Each agent runs exactly as its role is configured." (`lib/roleStaffing.ts:187-191`). Board hint is a shortened rewrite: use the board text for auto; keep the code text for fixed (Not designed). Choosing the default clears the field (`projectStaffingPatch`). |
| Goal (`staffingGoal`: `balanced` default, `speed`, `cost`) | seg "Balanced" · "Speed" · "Cost"; no hint | `data-testid="project-staffing-goal"`; code hints per value ("Higher tiers sooner, at a higher cost." etc., `roleStaffing.ts:192-198`). Board has none; **keep the per-value hint** (one line) because it says what Speed costs. |
| Review (`reviewPolicy`: `risk` default, `always`, `never`) | seg "By risk" · "Always" · "Never"; no hint | `data-testid="project-review-policy"`; per-value hints exist (`roleStaffing.ts:199-205`). Keep, one line. |
| Ask before using a more capable model (`askBeforeStrongerModel`) | switch (off), hint "When a retry would use a stronger model than the role’s." | `ask-stronger-switch`; hint today "Applies when a retry of a failed agent would use a stronger model than its role. You are asked first." Currently in Spending limits › How big a run can get (`LimitsSection.tsx:374`); moves here. |

**Card "Testing"** + tag Development builds (`ProjectConnection.tsx:149-158`)

| Setting | Control | Code today |
| --- | --- | --- |
| Run on the mock adapter (`provider.id === 'mock'`) | switch, hint "Scripted runs, no tokens." | Renders only when `appInfo.mockAdapter || mock` (`ORGAI_MOCK=1` build). `data-testid="mock-adapter-toggle"`, aria-label "Run on the scripted mock adapter" (board label "Run on the mock adapter": the visible label and the card title match the code's row title; keep the longer `aria-label`). Saves with `saveProjectNow` and swaps `provider.id`. Hint when on and loaded: "On: runs use scripted data, not the connection above."; when on but not loaded: "Not loaded in this app. Turn off to use your connection." Keep. |

**Model-change notices** (`RemapNotices.tsx`, scoped to the project): stack of up to 3 `RemapNotice` ("Models updated for N project(s) <cause>") with **Undo** per project and dismiss, "+N more" / "Show fewer". Not designed: keep at the top of the pane, above the first card.

**Interactions (Models).** Pick radio (local `pending`); Review changes opens `RemapPreviewDialog`; Cancel clears `pending`; Apply remaps (IPC `projects:remapModels`); Undo on the notice (`undoRemap`). Staffing controls patch the project (debounced). Mock toggle saves now. All **Exists**.

**Tests (Models).** `e2e/project-connection.mjs` lines 138-168 click the **Basics** tab and wait for `#settings-section-connection`: change both to the **Models** tab (the section id stays). `e2e/connections.mjs` (`mock-adapter-toggle`). `e2e/permissions.mjs` (`project-staffing` if asserted; its Advanced-closed tab-stop checks go). New checks: Role models list is visible without a disclosure; "Edit on Team" lands on the Team tab.

### 3.3 Pane Permissions (`PsPermissions`)

![Permissions](../screens/PsPermissions.dark.jpg)

Context sentence: "When the team asks, and what it may touch." Pane id `permissions`.

**Card "How much the team asks you"** (right: mono "applies to new runs"; code: description "Applies to new runs in <project name>.", `PermissionsSection.tsx:135`)

| Element | Board | Code today |
| --- | --- | --- |
| Three mode tiles (`permissionMode`) | `.og-tile` buttons in `.og-auto`: **Ask before risky actions** ("Every edit and command asks. Most prompts."), **Edit freely, ask for commands** ("Edits inside the project and its allowed folders go through; commands still ask."), **Go ahead within the rules** with chips Recommended and Current ("A safety check approves routine calls and asks when unsure. Fewest prompts."); selected tile `is-selected` | `PermissionModeCards.tsx` (`data-testid` `permission-mode-cards`, `permission-mode-card` with `data-mode`): native radio group, `PRIMARY_MODES = default, acceptEdits, auto` (line 12). Each card also shows three freedom bars, the **exact mode name** (`PERMISSION_MODE_SHORT`: "Ask for everything risky", "Auto-accept edits", "Unattended", "Never ask", "Plan only", "Bypass all prompts") and the one-line trade-off (`PERMISSION_MODE_TRADEOFF`, `shared/view/permissionCopy.ts:574`). **Differs:** the board omits the exact mode name and the bars, and shortens three descriptions ("The model's safety check" becomes "A safety check"; the acceptEdits and Bypass texts lose a clause). Impl notes say the exact name stays visible so a title never competes with the name run chips and the CLI use (`docs/design/ui-overhaul/impl-settings.md` line 40); `e2e/permissions.mjs` checks `.perm-card-mode`. **Conflict, open question 1: keep the exact mode name as secondary mono text on each tile.** Descriptions: keep the code strings (they are checked against both providers). |
| More options | `.og-disc` "More options: never ask, plan only, skip all checks" open, three more tiles **Never ask** ("Never shows a card: anything a rule does not cover is refused."), **Plan only** ("Agents only read and plan; nothing is changed."), **Skip all checks** (chip "Throwaway folders only" in danger colours; "Nothing asks, nothing is checked.") | `perm-more-toggle` (`permission-mode-more`), text "More options: never ask, plan only, skip all checks" / "Fewer options"; open and not collapsible when the saved mode is one of them (`inMore`). Bypass tile today: tag "Dangerous: only for throwaway folders" and the text "Nothing asks, nothing is checked. Only for throwaway folders." **Differs;** code wins, or board chip text with the same meaning (open question 5). |
| Pending pick (keyboard) | not drawn | Arrow keys move the checked radio without saving; Enter or Space, or **Use <mode>** / **Keep <mode>** (`permission-mode-pending`, `permission-mode-use`, `permission-mode-keep`) commit or drop; a pointer click saves at once. Not designed: keep. |
| Confirm | motion table says "A mode that asks less: the confirm dialog rises in before anything changes" | **Today only Skip all checks confirms** in project settings: "Skip all checks for this project?", confirm label "Skip all checks", cancel "Keep the current mode", `permission-bypass-confirm` (`PermissionModeCards.tsx:158-171`). The run-level picker confirms every widening (`isWideningMode`, `components/runSettings/PermissionModeControl.tsx:104`; copy `wideningConfirmOptions`, `lib/runSettings.ts:206`). The board's motion row implies the project picker does the same. **New, renderer only, owner to confirm (open question 2).** Keep the Bypass confirm in any case. This weakens a gate: needs the Reviewer. |

**Card "In this mode"** (three `.og-row`, no controls; right text per row)

| Row | Board right text | Code today |
| --- | --- | --- |
| Edit files in the project | "Goes ahead" | `perm-effects` table (`data-testid="permission-mode-effects"`), `MODE_ACTIONS` (`PermissionModeCards.tsx:36`), `MODE_EFFECTS` (line 45) with `OUTCOME_LABEL` (line 25): Asks first, Asks except known-safe reads, Goes ahead, Goes ahead or the safety check decides, Safety check decides, Never asks, Not done, Read-only commands only, Goes ahead unchecked. |
| Run a command | "Asks unless a rule covers it" | same; the board's text is a hand-written sample for the Go-ahead mode. |
| Edit files outside the allowed folders | "Asks" | same. |

The card is **new as a card** (today a table inside the mode block); it shows the **chosen** mode's three outcomes and, while a pick is pending, the caption "What would happen with <mode> (not saved)" (line 210-212). Keep `MODE_FOOT` (the Never ask note "Anything that would need your approval is refused. Some providers still run work inside the project in a sandbox.") as the card's last line, and the sr-only live line (227). The strings come from `MODE_EFFECTS`; do not hard-code the board's.

Also not drawn, Not designed: keep, place in the first card as hint lines: "App default for new projects: <mode>" (`permission-mode-default`, `PermissionsSection.tsx:145-149`, plain fact; link to App settings General), the rules note `permission-mode-note` ("Saved rules and allowed folders apply in every mode except Plan only and Skip all checks." / "…are not used in this mode.") and `MODE_MORE` ("Approval cards appear in every mode except Never ask and Bypass. …", line 36; SPEC 6f: move to "Learn more").

**Card "This folder’s own agent settings"** (`FolderTrustSection.tsx`, `data-testid="folder-trust-section"`; renders only when the folder has config or the dialog is open: `state === 'none' && !open` returns null)

| Element | Board | Code today |
| --- | --- | --- |
| Row | label "Not reviewed yet", hint "Agents ignore them until you review and allow them.", button **Review** | Row title is the card's name "This folder's own agent settings"; the description is the state sentence (`folderTrustSentence`, `lib/folderTrust.ts:68`, `data-testid="folder-trust-status"`, `data-state` untrusted / changed / trusted): untrusted "Agents ignore this folder's own settings until you review and allow them. Allow lets agents use them from the next run.", changed "These settings changed since you allowed them. Agents ignore them until you review and allow them again.", trusted "Agents use this folder's own settings.<allowed on date>". Button `folder-trust-review-open`. **Differs:** board row label is a state word. Use the card title as the group, the row label "This folder’s own agent settings" and the state sentence as the hint (one line, may clamp with the full text in the dialog), button **Review**. |
| Dialog | not drawn | Keep `Dialog` "This folder comes with its own agent settings" (`folder-trust-dialog`): path, framing, state, per-section lists (hooks and helpers, MCP servers, env names, settings, rules, files) as plain text with hidden characters written out, **Close**, **Stop using these settings** (`folder-trust-revoke`, danger), **Allow these settings** (`folder-trust-accept`, primary), live line. `folderConfig.setTrust({ projectId, trust, digest })`. **Allowing is a gate-weakening action; the dialog and the digest check stay.** |
| Deep link | n/a | `openFolderTrustReview(projectId)` (`FolderTrustNotice.tsx:25`) opens this pane then the dialog; also used by the Projects grid and New run notice. |

**Cards "Reference folders (read only)" and "Allowed folders (read and change)"** (two `.og-card` in an `.og-auto` row, `--min: 320px`; count badge each)

| Element | Board | Code today |
| --- | --- | --- |
| Reference list (`referenceDirectories`) | `.og-row` path, hint "Commands that name it ask first", buttons **Allow changes**, **×** | `FolderListSection kind="reference"` (`AllowedDirectoriesSection.tsx:89`): rows `reference-folder-row` (`data-path`), access chip "Read only", **Allow changes** (`reference-folder-allow-changes`, moves it to Allowed in one save), remove `reference-folder-remove` (aria-label "Remove <path>"). Card hint "Read only. Commands that name these folders ask first." (`REFERENCE_FOLDERS_HINT`); empty "No reference folders." |
| Allowed list (`allowedDirectories`) | `.og-row` path, hint "Can change", **Make read only**, **×** | `allowed-folder-row`, chip "Can change", **Make read only** (`allowed-folder-make-readonly`), `allowed-folder-remove`. Card hint "Agents may read and change files here, under the project folder's permission mode." (`allowedFoldersHint`; engagements say "working folder's"); empty "No extra folders." |
| Add row (both) | input placeholder "An absolute folder path", **Browse**, **Add folder** | `<prefix>-input` (mono, `aria-label` "Reference folder path" / "Allowed folder path"), `<prefix>-browse` (`projects.pickDirectory`, adds at once), `<prefix>-add`; Enter adds; errors `<prefix>-error`; announce `<prefix>-announce`; dropped-folder notices `<prefix>-notice` with dismiss. |
| Rules | board hint is one line | Keep: at most 20 folders each (`PROJECT_ALLOWED_DIRECTORIES_MAX`; Browse and Add disable with a title), a folder already in the other list asks to move it first (`moveConfirmCopy` through `useConfirm`), main drops invalid folders and a notice says so. **A move to the writable list ("Allow changes", or adding a folder that is in the reference list) widens access; the move-on-add confirm stays.** The Allow changes button itself moves with no confirm today (observation, not changed). |

**Card "Saved permission rules"** (count; right ghost button "Reload saved rules")

| Element | Board | Code today |
| --- | --- | --- |
| Reload | ghost text button | `IconButton` "Reload saved rules" (refresh icon) `PermissionRulesPanel.tsx:193`; board uses text. Keep the accessible name. |
| Rule rows | mono rule, meta "Allow" / "Always ask" / "Never", **Remove** (ghost) | `rule-row` (`data-rule`): code, kind chip (`rule-kind`, `data-kind`), "saved N times" chip (`rule-count`), explanation line, **Remove** (danger variant, `rule-remove`, "Removing…" while busy). Keep chips and explanation (Not designed: place them in the meta line); the board's Remove is ghost: **motion table says "Rule removed: the row fades out and the list closes up"** (`motion-exit`, `motion-collapse`). |
| Add row | mono input placeholder "Bash(npm test:*)", **Examples** (ghost), **Add rule** | `rule-input`, `rule-add`, examples are a `details` "Examples" with `rule-example` chips and a hint ("A command prefix, an exact command, a whole tool or an MCP server. Each step of a && command must be covered."); live line `rule-draft-kind` / `rule-draft-warning` / `rule-draft-error`. On the board "Examples" is a button: make it open the same example chips (popover or inline row). Placeholder comes from `rulePlaceholder(location)`. |
| Where saved | hint under the list "Saved in .claude/settings.local.json in the project folder." | `rulesSavedIn(location)`: folder "Saved in .claude/settings.local.json in the project folder." or app "Saved in OrgAI for this project." (engagements). Engagement placeholder and examples differ (`ruleExamples`, `rulePlaceholder`). |
| Rules the app ignored | not drawn | Not designed: keep the second list (`rules-ignored`, `rule-ignored-row`, `rule-ignored-remove`, status `rules-ignored-status`) under the rules card. |

**Interactions (Permissions).** Mode pick: `patch({ permissionMode })` (debounced save) after the confirm where one applies. Folders: `saveProjectNow` per change. Rules: `permissions.list/add/remove` IPC through `PermissionRulesPanel` (**Exists**). Section deep links `settings-section-permissions`, `-allowed-folders`, `-rules` (`PROJECT_SETTINGS_SECTIONS`, `PermissionCard.tsx:144` opens Rules): the "Rules and folders you allowed" disclosure (`permissions-summary-toggle`) is gone, so `useSectionTarget` (`PermissionsSection.tsx:48-80`) no longer opens anything first; it only scrolls and focuses the card heading. The one-line summary ("3 rules and 1 folder you allowed", `allowedSummary`) has no home on the board; the counts are the cards' count badges.

**Tests (Permissions).** `e2e/permissions.mjs` (929 lines): `permissions-summary`, `permissions-summary-toggle` (5 uses), the Advanced `details` helpers `setAdvanced` and `details[data-testid=settings-advanced][data-pane=…]` (about lines 430, 539-545, 684, 730-745), the "at most 4 tab stops" checks (lines 490-500), `perm-location`, `perm-rule-chip`, `permission-mode-*`, `permission-bypass-confirm` (line 575), `.perm-card-mode` names. `e2e/folder-trust.mjs` (`#settings-section-permissions` line 82, `folder-trust-*`). Rewrite the disclosure and tab-stop parts; keep the rest.

### 3.4 Pane Spending limits (`PsLimits`)

![Spending limits](../screens/PsLimits.dark.jpg)

Context sentence: "A run pauses and asks you when it reaches a limit." Pane id `limits`. Replaces `LimitsSection.tsx`, `MonthSpend.tsx`, `limits/limitCopy.ts` stays (words).

**Card "Spent in December"** (month name from the clock; right button **See where it went**)

| Element | Board | Code today |
| --- | --- | --- |
| Figure | `.og-stat-value` "$61.30", delta line "11 runs · 1 not priced" | `MonthSpend.tsx:26-80` (`data-testid="limits-month-spend"`): title "Spent in <Month>: <cost>" (`at least` when partial, `unknown` when null), line "N runs so far, M without a known price.", "Nothing spent in <Month> yet" with "No runs in this project this month.", "Loading this month…", failure "This month's spend is not available" / "The Usage page may still show it." Source `runs.usageOverview({ since: monthStart, projectIds, limit: 1, bucket: 'month' })`. **Unknown cost is never $0:** show "Not priced" or a lower bound ("$61.30+"), never $0; the board's sample has a priced total only. |
| Meter | `.og-meter` at 41%, text "41% of the $150 monthly limit" | **New.** Today the hero has no meter ("a monthly limit is not a project setting", `MonthSpend.tsx:23`), but `maxMonthlyUsd` exists. Draw the meter only when `maxMonthlyUsd` is set and the spend is known; the share is spend / limit; when partial say "at least"; with no limit set show no meter and no sentence. Amber at once near the limit, no blinking (motion table). Source for the share: the same figure as the "One month" row's "Spent so far" (`runInsights.projectSpend`, `.month.spentUsd`, `useEffect` at `LimitsSection.tsx:199-210`) rather than `usageOverview`, so the two numbers agree (open question 4). Renderer only. |
| Per-run line | not drawn | Today "Each run stops at $5.00." (`MonthSpend.tsx:73`); the per-run cap has its own row now, so the line is dropped. |
| See where it went | button | `limits-see-usage`: `setUsageFilters({ period: this-month, projectIds: [id] })` then `setView('usage')`. Keep. |

**Card "Limits"** (right mono "estimated prices"; code `description` is the 58-word lead, `LimitsSection.tsx:333`, to move to "Learn more")

| Setting (field) | Board | Code today |
| --- | --- | --- |
| Estimated-cost cap per run (`maxBudgetUsd`) | input "$5.00", hint "Blank or 0: no cap. An unknown price also stops the run." | `UsdInput` `limit-run-input`, `type=number`, placeholder "No limit", commits on blur or Enter; blank or <= 0 means no cap; rounded to cents. Hint today "Pauses a run session at this estimated cost. Unknown price also stops it. Blank or 0: no cap. On a plan it is a safety cap, not money billed." (`LimitsSection.tsx:216`): the plan clause goes to "Learn more". Row label unchanged. |
| One day (`maxDailyUsd`) | input "$25.00", hint "Spent so far: $4.20." | `limit-day-input`; hint = `spentText(...)` + `reachedText(...)`: "Spent so far: at least $1.20. 1 run has no known price and is not counted." / "Already reached: new runs will not start until the day ends or you raise it, and a live run will pause." Keep both sentences, the second only when reached. Label "One day". aria-label today "Spending limit for one day". |
| One month (`maxMonthlyUsd`) | input "$150.00", hint "Spent so far: $61.30." | `limit-month-input`; as above. |
| When a limit is reached (`onSpendLimit`) | `.og-seg` "Pause and ask me" · "Stop the run", hint "A paused run waits until the period resets or you raise the limit." | `SegmentedControl`, default pause. Same strings. |
| Warn me at (`AppSettings.spendWarnPercent`, **app setting**) | **not on this pane**; a line under the cards "“Warn me at” applies to every project, so it lives in app settings." + link **App settings** | `SpendWarnRow` (`LimitsSection.tsx:127-175`), Select "Off / 50% of a limit / 80% / 90%", writes `settings.set`; desktop-only (`desktopOnlySettingChanges`, `projectSaveGuard.ts:166`). **No App settings board draws it** (checked `reference/SetGeneral.html` and `source/p-settings.mjs`). Without a destination the setting is lost. **Not designed: keep. Place "Warn me at" in App settings (General) in the same change; the link "App settings" goes to `SetGeneral`.** Open question 4. |

A "Saved" and the meter redraw (`motion-draw-grow`, `is-redraw`) follow every limit edit (`p-motion.mjs:144`).

**Card "Plan guard"** + tag Subscription plans (renders only when `projectMetering(project, connections) !== 'metered'`, `LimitsSection.tsx:222`)

| Setting (field) | Board | Code today |
| --- | --- | --- |
| Plan guard (`preferEverydayNearLimit`, legacy `preferSonnetNearLimit`; read with `planGuardOf`) | `.og-select` Automatic / On / Off, hint "Uses the everyday tier past 80% of the weekly window." | `Select` options Automatic (clears both fields) / On / Off. Hint today "Everyday tier past 80% of the weekly window." (`SETTINGS_COPY.planGuard`). Keep writing both fields. |
| Stop at a share of the five-hour window (%) (`maxWindowShare`) | input placeholder "Off", hint "Stops a run above this share." | `input type=number` min 1 max 100, `aria-label` "Stop at a share of the five-hour window (%)"; clearing sets undefined. |
| Schedules near a plan limit (`schedulesNearPlanLimit`) | select "Run as usual", tag **No control today**, hint "The project stores this choice; options to be confirmed." | **No control in the renderer today** (grep finds no use). Stored, desktop-only in the save guard (may be turned off or kept, never on: `projectSaveGuard.ts:104`). The board's placeholder wording and the single option "Run as usual" are not decided. **Not built until the owner decides options and words (SPEC 6f item 4); the stored value must survive saves.** |
| Plan guard line | not drawn | `perm-plan-line`, `data-testid="plan-guard-line"` (`LimitsSection.tsx:323`), text from `planGuardLine(mode, maxWindowShare)` e.g. "Plan guard: automatic. Uses the everyday tier past 80% of your weekly window. A run that reaches a plan limit pauses until it resets." plus "Stops at N% of the five-hour window." when a share is set. `e2e/permissions.mjs` asserts it. **Not designed: keep, as the card's last line** (open question 5). |

**Interactions (Limits).** All number inputs commit on blur or Enter (`UsdInput`), then `patch` (debounced `projects.save`). **Exists.** The renderer is the desktop window, so it may raise and clear caps; main refuses a raise from any other surface (section 5). Keep the key-repeat-safe behaviour: nothing here starts a run.

**Tests (Limits).** `e2e/limits-checks.mjs` (`limit-run-input`, `limit-day-input`, `limit-month-input`, called from `e2e/maintenance.mjs`; `agents-per-run-switch` and `ask-stronger-switch` now live on Runs and Models), `e2e/permissions.mjs` (about lines 504-540, 651-703: `plan-guard-line`, "only the per-run, day and month number inputs are visible at rest" which no longer holds, `getByLabel('Stop at a share of the five-hour window (%)')`), `e2e/run-hold.mjs` and `e2e/self-help.mjs` (`limit-run-input`), `e2e/usage.mjs` is App settings only. `lib/…/limitCopy.test.ts` (`components/limits/limitCopy.test.ts`) stays.

### 3.5 Pane Runs (`PsRuns`)

![Runs](../screens/PsRuns.dark.jpg)

Context sentence: "How big a run can get and how it keeps going." New pane id `runs`. Gathers settings from Spending limits and from Permissions › Advanced. Section id `settings-section-team-assistant` (the Team tab's "Team assistant settings" link, `TeamAssistantTray.tsx:129`) moves from pane `permissions` to `runs` (`atlas.ts:246`); `PROJECT_ADVANCED_SECTIONS` (`atlas.ts:253`) is deleted and `team-assistant-select` is focused directly after the pane opens.

**Card "How big a run can get"** (`id settings-section-run-size`)

| Setting (field) | Board | Code today |
| --- | --- | --- |
| Max subagent depth (`maxSubagentDepth`) | select "Automatic (2 from the chart)", 1 to 5; hint "1: reports cannot create subagents." | `Select`, options `Automatic (<n> from the chart)` and 1 to `MAX_SUBAGENT_DEPTH_LIMIT` (`effectiveSubagentLimits`, `shared/defaults`). Hint static. A lower explicit value narrows; raising is window-only in main. |
| Max concurrent subagents (`maxConcurrentSubagents`) | select "Automatic (8)"; hint "Reports that may run at once." | options 1, 2, 4, 8, 12, 16, 24, 32 plus a saved off-list value (`CONCURRENCY_CHOICES`). |
| Limit how many agents one run starts (`maxAgentsPerRun` set or not) | switch; hint "Continuing an ended run starts a new count." | `agents-per-run-switch`; turning on writes 20, off clears. |
| Most agents in one run (`maxAgentsPerRun`) | input "20"; hint "From 1 to 500." | `ClampedNumber` 1 to `PROJECT_MAX_AGENTS_PER_RUN_LIMIT` (500). **Today the row shows only while the switch is on;** the board draws it always. Build: show it always, disabled (and showing the last value) while the switch is off, or keep it hidden when off; open question 5. |

**Card "Keeping a run going"**

| Setting (field) | Board | Code today |
| --- | --- | --- |
| Keep going until the plan is complete (`autoContinue`, default true) | switch (on); hint "Re-prompts when plan steps remain." | **Changes behaviour:** today the row exists only when `autoContinue === false` (legacy row, `PermissionsSection.tsx:245-254`), so it cannot be turned off from here. SPEC 6f change 2: always shown as a switch. `patch({ autoContinue })`. |
| Max automatic continues per run (`maxAutoContinues`) | input "40"; hint "Stops nudging a run after this many." | `ClampedNumber` 0 to `MAX_AUTO_CONTINUES_LIMIT`, default `DEFAULT_MAX_AUTO_CONTINUES`; disabled while `autoContinue` is off (`PermissionsSection.tsx:215`). Keep. |
| Let runs message each other (`runMessaging`) | switch; hint "Orchestrators can exchange short notes." | default on for code, off for engagements (`runMessagingOn`); engagements' hint "Off by default for engagements." (`RUN_MESSAGING_ENGAGEMENT_DESCRIPTION`). Keep the engagement hint. |

**Card "Team assistant"**

| Setting (field) | Board | Code today |
| --- | --- | --- |
| Team assistant (`teamReview.auto`: off, free, ai) | select "AI suggestions" · "Free checks" · "Off"; hint "Also asks the model; sends the names of found tools and skills." | native `select` `data-testid="team-assistant-select"`; options from `TEAM_ASSISTANT_COPY` (Off, Free checks, AI suggestions); the hint follows the selected option ("Never looks for missing tools or skills." / "Checks your runs without the model." / "Also asks the model; sends the names of found tools and skills."). Keep per-option hint. The Team tab's "Quick check default" proposal (SPEC 9 item 10) is out of scope here. |
| Check after every (`teamReview.everyRuns`) | input "3 runs", tag **No control today**, hint "Stored as 3 runs." | No control today. Not built until options and wording are decided. |
| Token budget for a check (`teamReview.tokenBudget`) | input "20,000", tag No control today | No control today (only `SkillEvaluationPanel.tsx` reads a token budget, read only). |
| Evaluate skills from past runs (`skillEvaluation.enabled`, `.tokenBudget`) | switch (on), tag No control today, hint "Stored with its own token budget." | No control today (`SkillEvaluationPanel.tsx:118,304` only reads it; missing = follows the Team assistant, on exactly when `auto === 'ai'`). |

**Card "Housekeeping"**: **Runs to keep** (`keepRuns`), input "100", hint "Older finished runs are deleted." `ClampedNumber` 1 to 5000, default `DEFAULT_KEEP_RUNS` (`LimitsSection.tsx:396-412`). Today under Spending limits › Advanced.

**Interactions (Runs).** All patch the project (debounced save). The three guarded caps follow section 5.

**Tests (Runs).** `e2e/limits-checks.mjs` (`agents-per-run-switch`), `e2e/permissions.mjs` (`team-assistant-select` line 57 area, `getByRole('switch', { name: 'Let runs message each other' })` line 745, "Team assistant settings opens Permissions Advanced", line 684: must open the Runs pane instead).

### 3.6 Pane Branches (`PsBranches`; **Maintenance** on an engagement)

![Branches](../screens/PsBranches.dark.jpg)

Context sentence: "How changes reach your code." Pane id `maintenance`, label Branches for code. **The board draws only the code project.** The engagement variant, labelled Maintenance, has the same pane id and keeps today's content (below).

**Card "Where work happens"** (`WorkCopiesSection.tsx`, `data-testid="work-copies-section"`)

| Setting (field) | Board | Code today |
| --- | --- | --- |
| Isolate writers in worktrees (`isolateWriters`) | switch (on), hint "Automatic: git repository found." | Code: default on (`v ? undefined : false`); hint by state (`ISOLATE_WRITERS_STATE`: "Automatic: git repository found.", "Off: not a git repository.", "Off for this project.", "On, but this folder is not a git repository, so writers use the folder itself."). Cannot be turned on without git (switch disabled with a title) but a stored on can always be turned off. Probes `projects.checkPath(path)` (`isGitRepo`). |
| Review each report’s changes before merge (`reviewMerges`) | switch (off), hint "You merge, hold or discard each diff." | Disabled (hint "Needs worktree isolation (above).") when not isolated. Turning it **off** drops the per-diff review: main treats a settings card that turns `reviewMerges` off as a widening for non-desktop approvals (`projectSaveGuard.ts` doc, line 46). In the window the switch saves at once; keep. |
| Engagement (not drawn) | n/a | Card titled "Separate copies" with the line "For engagement folders that are git repositories."; row label "Give each writer its own copy (git worktrees)" with `isolateWriters: true` as opt-in (`v ? true : undefined`); hint "Off for this project." / "On for this engagement: writers work in separate git copies of the working folder." / "On for this engagement, but the folder is not a git repository, so writers work in it directly." Today the card is hidden until opted in (or on this visit). SPEC 6f change 3: always a normal switch on engagements. |

**Card "Before anything reaches main"** (`BranchRulesSection.tsx`, `data-testid="branch-rules-section"`; code projects only)

| Setting (field) | Board | Code today |
| --- | --- | --- |
| Main branch (`mainBranch`) | select "Automatic (main)" · main · dev, hint "Finished work is merged here." | `Select`, options `Automatic (<detected>)` / `Automatic (the repository's default)`, local branches from `gitInfo.branches`, and "<name> (not found)" for a stale value; disabled while loading or with no branches. Window-only in main. |
| Tests must pass (`requireTestsPass`) | switch (on), hint "A failure stops the merge." | `require-tests-switch`. Hint today "Runs the test command in the finished copy first. A failure stops the merge." **This is the test gate:** main runs the command in the finished copy before the merge, a failure refuses it, an empty command refuses the merge (`testGate.ts`, `docs/agent-notes/core-runtime.md` "Test gate"). Window-only in main; keep the switch with no extra dialog (none today). |
| Test command (`testCommand`) | mono input "npm test", hint "Runs in the finished copy. Merges are refused while this is empty." | `test-command-input`, mono, one line, max `PROJECT_TEST_COMMAND_MAX_CHARS`, commits on blur or Enter, placeholder "npm test", invalid state when the gate is on and the field empty; hint swaps ("Runs in the finished copy, for example npm test." when fine). Show the "refused while empty" hint only when the gate is on and the field is empty, as today. |
| Keep branches of failed runs for (`keepFailedBranchesDays`) | select "7 days" (Keep them, 1, 14, 30, 90 days) | options "Keep them", 1 day, 7, 14, 30, 90 days plus a saved off-list value; hint "Then failed copies are removed when OrgAI starts with no run working." (board shortened to "Then removed when OrgAI starts with no run working."). Window may raise or clear, never lower from other surfaces. |
| Branch name pattern (`branchNamePattern`) | mono input, tag **No control today**, placeholder "orgai/{run}-{slug}", hint "The project stores a pattern; nothing edits it yet." | **No control in the renderer.** Main validates (`BRANCH_NAME_PATTERN_RE`, placeholders `{task}`, `{role}`, `{id}`: `shared/types.ts` field doc). The board's placeholders `{run}` and `{slug}` do **not** match the stored placeholders `{task}`, `{role}`, `{id}`. Not built until the owner decides (SPEC 6f item 4); when built use the stored placeholders. Never changeable from a non-desktop surface. |
| Finished copies on this computer | text "3 copies · 48 MB", hint "Copies agents leave behind. Merged work is safe." | `finished-copies-size` (`role=status`): "Measuring…", "Could not be measured", "None", "N copies · <size>" ("at least" when truncated). Read only; a size never shows as 0. |

**Card "Report branches waiting"** (count; right ghost **Refresh**; `MaintenanceSection.tsx:247-313`)

| Element | Board | Code today |
| --- | --- | --- |
| Rows | name (mono), meta "Failed on Tuesday · 4 commits", buttons **View diff** (ghost), **Merge into main checkout**, **Discard** (ghost), **Delete branch…** (ghost, danger text) | Row: branch `code`, chips "directory missing", "N uncommitted", "N commit(s) ahead", last commit time, last commit subject (**untrusted text, plain text**), changed files (first 10, "+N more"). Buttons: **Merge into main checkout** (primary; "Merging…"; `maintenance.integrateWorktree`; runs through the test gate and main branch rules; no confirm), **Discard** (danger; confirm `Discard <branch>?`, "Its N commits and any uncommitted files are lost. This cannot be undone.", confirm label "Discard branch"), **Delete branch…** (danger, `data-testid="delete-branch"`; hidden for the checked-out, default and main branches and until `gitInfo.summary` answers), **View diff** / "Hide diff" (`maintenance.diffWorktree`, inline `DiffView`). **Merge button:** the board omits it on the "no commits" row; code always shows it. **Keep today's behaviour (always shown); open question 5.** |
| Empty | not drawn | "No report branches waiting" with the refresh icon. Per SPEC 3 an empty list is one muted line inside the card, or the card is not drawn if it can never show; keep the line. |
| Hint under the list | not drawn | "Left by conflicts or interrupted runs. Merging commits leftovers first; conflicts keep the branch." Not designed: keep as the card's hint. |
| Delete branch confirm | "a confirm dialog always comes first" | `useConfirm`: title "Delete the branch <branch>?", body `delete-branch-body` ("This deletes the branch X [and its finished copy]. Its N commit(s) not merged into main [and M uncommitted file(s)] are lost. This cannot be undone."), confirm "Delete branch" (`delete-branch-confirm`, danger), cancel "Keep branch". **Key-repeat guard:** a ref `deleting` (`MaintenanceSection.tsx:178-204`) refuses a second call while the first confirm or delete is open; the Cancel button takes initial focus (`Dialog.tsx:120`, `data-autofocus`). Keep both. `maintenanceExtra.deleteBranch` is the call. |
| Result notice | not drawn | `maintenance-notice` (`.draft-box`, `role` status or alert, focusable) shows each result; keep as a notice at the top of the pane or under the card. `e2e/maintenance.mjs:49` selects `#settings-section-maintenance > .draft-box`: keep the id on the pane's wrapper or change the selector. |

**Card "Org chart and setup"**

| Element | Board | Code today |
| --- | --- | --- |
| Row | label "Last reviewed 2 Dec", hint "The Architect proposes changes for you to approve.", button **Review the org chart and setup** (link to Team) | Row title "Org chart and setup", description "The Architect proposes changes for you to approve. The architecture document was updated <date>." (engagement: "The plan was updated <date>."), button `maintenance-org-review`: "Starting…", "Open the org change session" while one is live, else "Review the org chart and setup"; calls `useOrgChange(project).revise('')` (one start path with the Team tab). **Differs:** the board's label "Last reviewed 2 Dec" is a date; code has `setup.architectureUpdatedAt` ("was updated"), not a "last reviewed" date. Use the code's card title and sentence; the date clause is the hint. The button is not a link to Team: keep the call. |

**Card "Danger zone"**

| Element | Board | Code today |
| --- | --- | --- |
| Remove OrgAI files from repository | label as shown, hint "Deletes the files OrgAI created here. Your own files stay.", danger button **Remove** | Code projects: text "Deletes the files OrgAI created in this repository. Your own files stay." plus a "Learn more" disclosure listing the architecture path, a CLAUDE.md section and the `.git/info/exclude` entry; danger button "Remove OrgAI files from repository" ("Removing…"). Confirm `Remove OrgAI files from this repository?` / "The project itself stays in OrgAI; its approved architecture is cleared." / **Remove files**; `maintenance.uninstallRepo`. **Button text differs (board "Remove", code the full phrase); the row label carries the phrase on the board, so keep the confirm dialog and the accessible name "Remove OrgAI files from repository".** |
| Forget this engagement… | row + tag Engagement only, hint "Also offers “Clear everything…” for its knowledge.", danger **Forget** | Engagements only. Text `ENGAGEMENT_DANGER_TEXT` ("Deletes everything OrgAI keeps for this engagement: …"), buttons **Forget this engagement…** (`forget-engagement`, `useForgetEngagement` dialog, counts open runs) and **Clear everything…** (`knowledge-clear`, disabled when the graph is empty with "Nothing recorded yet."; confirm "Clear everything the team recorded?" with the counts, "Clear everything", `knowledge-clear-confirm`). The board's single "Forget" button and a hint are not enough: **Not designed: keep both buttons and both confirms** (put "Clear everything…" as its own row). On a code project this row does not exist. |
| Engagement-only Maintenance | not drawn | Keep: the line `maintenance-engagement-line` (`MAINTENANCE_ENGAGEMENT_LINE`: "OrgAI keeps its notes for this engagement in its own data folder. Nothing is written to your working folder." or the isolation variant), branches list (shown when isolation is on or leftovers exist), org chart row, no branch-rules card. |

**Interactions (Branches).** Rows call `maintenance.listWorktrees`, `integrateWorktree`, `discardWorktree`, `diffWorktree`, `maintenanceExtra.deleteBranch`, `uninstallRepo`; after each action the list refreshes and `loadProjects()` runs (`MaintenanceSection.tsx:124-136`). Motion: a merged or discarded row fades out and the list closes up, the count changes (`p-motion.mjs:146`). **Exists.** Deep link: `settings-section-maintenance` from the Projects grid chip "N branches waiting" (`ProjectsGrid.tsx:186`).

**Tests (Branches).** `e2e/maintenance.mjs` (tab 'Branches' lines 75,153,155; `#settings-section-maintenance > .draft-box` line 49; `delete-branch`, `delete-branch-confirm`, `finished-copies-size`, `branch-rules-section`; also calls `limits-checks.mjs`), `e2e/permissions.mjs` (tab 'Branches', line 612). Add a unit or e2e check that holding Enter on the Delete branch confirm opens one dialog and deletes once.

### 3.7 Inventory: every project setting at `7d48c13e` and where it goes

Checked by reading `Project` (`src/shared/types.ts:693`) and every pane component. "Not on a board" means the board draws no control for it.

| Project field | Component today | Label today | Control | Pane in the design | Board |
| --- | --- | --- | --- | --- | --- |
| `kind` | `GeneralSection` | "Kind: …" line | text | Basics | drawn (as row) |
| `name` | `GeneralSection` | Name | input | Basics | drawn |
| `client` | `GeneralSection` `ClientField` | Who or what it is for | input | Basics (engagement) | drawn |
| `path` | `GeneralSection` | Working directory | path + Change folder | Basics | drawn |
| `brief` | `GeneralSection` | Project brief | textarea | Basics | drawn |
| (engagement document, not a field) | `EngagementPlanSection` | Engagement plan | view, editor, 2 buttons | Basics (engagement) | partly drawn (rows only; editor and view **Not designed: keep**) |
| `knowledgeAutoContext` | `ContextNotesSection` | Add known items to what agents receive | switch | Basics (engagement) | drawn |
| `provider.connection` | `ProjectConnection` | Default connection for roles | radio list | Models | drawn |
| `provider.id` (mock) | `ProjectConnection` | Run on the mock adapter | switch | Models (dev builds) | drawn |
| `roles[].model`, `tier` (read only) | `ProjectConnection` | Role models | list | Models | drawn |
| `staffing` | `StaffingSettings` | Staffing | seg | Models | drawn |
| `staffingGoal` | `StaffingSettings` | Goal | seg | Models | drawn |
| `reviewPolicy` | `StaffingSettings` | Review | seg | Models | drawn |
| `askBeforeStrongerModel` | `LimitsSection` | Ask before using a more capable model | switch | Models | drawn |
| `permissionMode` | `PermissionModeCards` | (group "How much the team asks you") | 6 radio cards | Permissions | drawn (3 + 3) |
| `folderConfigTrust` (main-owned) | `FolderTrustSection` | This folder's own agent settings | Review, dialog | Permissions | drawn (row) |
| `referenceDirectories` | `FolderListSection` | Reference folders (read only) | list, add, move | Permissions | drawn |
| `allowedDirectories` | `FolderListSection` | Allowed folders (read and change) | list, add, move | Permissions | drawn |
| saved rules (not a field; `permissions.*` IPC) | `PermissionRulesPanel` | Saved permission rules | list, add, remove | Permissions | drawn |
| `maxBudgetUsd` | `LimitsSection` | Estimated-cost cap per run | USD input | Spending limits | drawn |
| `maxDailyUsd` | `LimitsSection` | One day | USD input | Spending limits | drawn |
| `maxMonthlyUsd` | `LimitsSection` | One month | USD input | Spending limits | drawn |
| `onSpendLimit` | `LimitsSection` | When a limit is reached | seg | Spending limits | drawn |
| `spendWarnPercent` (**app setting**) | `LimitsSection` `SpendWarnRow` | Warn me at | select | **App settings** | drawn only as a link; no destination board. **Not designed: keep, place in App settings.** |
| `preferEverydayNearLimit`, `preferSonnetNearLimit` | `LimitsSection` | Plan guard | select | Spending limits | drawn |
| `maxWindowShare` | `LimitsSection` | Stop at a share of the five-hour window (%) | number | Spending limits | drawn |
| `schedulesNearPlanLimit` | none | n/a | none | Spending limits | drawn as "No control today" |
| `maxSubagentDepth` | `LimitsSection` | Max subagent depth | select | Runs | drawn |
| `maxConcurrentSubagents` | `LimitsSection` | Max concurrent subagents | select | Runs | drawn |
| `maxAgentsPerRun` | `LimitsSection` | Limit how many agents one run starts; Most agents in one run | switch + number | Runs | drawn |
| `autoContinue` | `PermissionsSection` (only when false) | Keep going until the plan is complete | switch | Runs | drawn (always) |
| `maxAutoContinues` | `PermissionsSection` | Max automatic continues per run | number | Runs | drawn |
| `runMessaging` | `PermissionsSection` | Let runs message each other | switch | Runs | drawn |
| `teamReview.auto` | `PermissionsSection` | Team assistant | select | Runs | drawn |
| `teamReview.everyRuns`, `.tokenBudget` | none | n/a | none | Runs | drawn as "No control today" |
| `skillEvaluation` | none (read only in `SkillEvaluationPanel`) | n/a | none | Runs | drawn as "No control today" |
| `keepRuns` | `LimitsSection` (Advanced) | Runs to keep | number | Runs | drawn |
| `isolateWriters` | `WorkCopiesSection` | Isolate writers in worktrees; engagements "Give each writer its own copy (git worktrees)" | switch | Branches / Maintenance | drawn (code); engagement label **Not designed** |
| `reviewMerges` | `WorkCopiesSection` | Review each report's changes before merge | switch | Branches | drawn |
| `mainBranch` | `BranchRulesSection` | Main branch | select | Branches | drawn |
| `requireTestsPass` | `BranchRulesSection` | Tests must pass | switch | Branches | drawn |
| `testCommand` | `BranchRulesSection` | Test command | mono input | Branches | drawn |
| `keepFailedBranchesDays` | `BranchRulesSection` | Keep branches of failed runs for | select | Branches | drawn |
| `branchNamePattern` | none | n/a | none | Branches | drawn as "No control today" |
| finished copies (read only) | `BranchRulesSection` | Finished copies on this computer | text | Branches | drawn |
| report branches (not a field) | `MaintenanceSection` | (Branches) | list and 5 actions | Branches | drawn (rows); chips and diff **Not designed: keep** |
| org chart review (not a field) | `MaintenanceSection` | Org chart and setup | button | Branches | drawn |
| remove OrgAI files (not a field) | `MaintenanceSection` | Remove OrgAI files from repository | button | Branches | drawn |
| forget engagement, clear knowledge (not fields) | `MaintenanceSection` | Forget this engagement…; Clear everything… | 2 buttons | Maintenance (engagement) | Forget drawn; **Clear everything… Not designed: keep** |

Not shown on this tab today and not shown in the design (Team tab or elsewhere, unchanged): `roles`, `mcpServers`, `plugins`, `skills`, `setup`, `id`, `createdAt`, `updatedAt`.

## 4. Interactions

Cross-pane behaviour. Per-pane interactions are in 3.1 to 3.6.

| Action | Result | Status |
| --- | --- | --- |
| Open Settings tab | Opens on `projectSettingsPane[projectId]` or Basics (`normalizeProjectPane`, `atlas.ts:217`); legacy ids `agents`, `connection`, `tools` still map (to `permissions`, `general`, `general`; change `connection` to `models`) | Changed |
| Pick a pane in the nav | `setProjectSettingsPane(projectId, id)`, scroll the page to top, new body fades in (`SettingsPage.tsx:53-58`) | Exists |
| Arrow keys in the nav | roving focus, wraps (`SettingsNav.tsx:52-60`) | Exists |
| Any field edit | `updateProject` then debounced `projects.save`, topbar "Saving…" then "Saved" | Exists (`useAppStore.ts:658`) |
| Field that must land at once | `saveProjectNow` (client, knowledge auto-context, folders, mock adapter) | Exists |
| Deep link from elsewhere | `openProjectSettings(projectId, section)` (`lib/openProjectSettings.ts`), `requestProjectSettingsSection`, `PROJECT_SECTION_EVENT`; callers: Projects grid (`maintenance`), `FolderTrustNotice` (`permissions`), `PermissionCard` (`rules`), `EngagementHome` (`engagementPlan`, `contextNotes`), `TeamAssistantTray` (`teamAssistant`), `CodeHome` (`limits`, `CodeHome.tsx:129`), `SettingsSearch`, `useAppNavigate.ts:165-167`, `Sidebar.tsx:271` | Changed: ids `connection` and `teamAssistant` land on `models` and `runs`; add pane-focus for `models` and `runs` |
| Link to an app pane | `requestAppSettingsSection(...)` then `setView('appSettings')` (AI providers, model prices, and the new "Warn me at" and App settings links) | Exists |
| Search | see 3.0 | New |
| "Edit on Team" | Team tab | New |
| Switch project in the sidebar | the pane for that project opens on General (`Sidebar.tsx:271`) | Exists |

## 5. New functionality

| Item | What the user gets | Needs | Rule |
| --- | --- | --- | --- |
| Six panes (Models, Runs added) | Every setting in one place; no "Advanced settings" | Shared types: `PROJECT_SETTINGS_PANES`, `PROJECT_SECTION_PANE`, `normalizeProjectPane` legacy map, delete `PROJECT_ADVANCED_SECTIONS` in `src/shared/view/atlas.ts`; renderer `lib/settingsMenu.ts`; self-help and open_in_app read the same atlas, so its tests must be updated (`settingsTarget.test.ts`) | Shared types |
| App group removed from the tab | project settings only | Renderer only (`AppSettingsView`/`ProjectSettingsPanes` split; App settings keeps its own nav) | none |
| "Warn me at" moves to App settings | same setting, new home | Renderer; the App settings page spec must draw it; `desktopOnlySettingChanges` still names `spendWarnPercent` (`projectSaveGuard.ts:166`) | Desktop-only setting stays desktop-only |
| Monthly meter in the hero | share of the monthly limit | Renderer; spend from `runInsights.projectSpend` | Unknown cost is never zero |
| "Keep going until the plan is complete" always a switch | can be turned off here | Renderer only | A change that can raise spend: Reviewer |
| Engagement "Give each writer its own copy" always shown | switch always on engagements | Renderer only | none |
| "Edit on Team", search | navigation and search | Renderer only | none |
| Mode confirm for any mode that asks less | confirm before widening | Renderer; reuse `isWideningMode`, `wideningConfirmOptions` | Weakens a gate: asks; Reviewer. Owner's yes needed |
| Fields with no control (`branchNamePattern`, `schedulesNearPlanLimit`, `teamReview.everyRuns`, `teamReview.tokenBudget`, `skillEvaluation`) | options and words decided first | **Not built.** Renderer plus the existing save guard; `branchNamePattern` needs the placeholder decision (`{task}`/`{role}`/`{id}` stored vs the board's `{run}`/`{slug}`) | `branchNamePattern` and `askBeforeStrongerModel` are never changeable from a non-desktop surface (`projectSaveGuard.ts:108-110`); `schedulesNearPlanLimit` may only be turned off from one |

**Guards (CLAUDE.md "Core rules": an action that spends or weakens a gate opens New run or asks, with key-repeat guards; UI overhaul runtime: caps and gates only narrow from a non-desktop surface).** This tab is the desktop window, so it may widen. Main enforces the rest in `src/main/host/projectSaveGuard.ts` (`desktopOnlyProjectChanges`, lines 50-112) on every `projects:save` from a socket client or the CLI. Any rebuild must keep saving the whole `Project` through `projects.save` (never a new channel that skips the guard).

| Change | Where today | What guards it |
| --- | --- | --- |
| Per-run cap `maxBudgetUsd` raise or clear | Spending limits | main: never raised or removed from a non-desktop surface (`projectSaveGuard.ts:96`) |
| Day and month caps raise or clear | Spending limits | main: never raised or removed (lines 88-93) |
| `onSpendLimit` | Spending limits | never changed from a non-desktop surface (105) |
| `maxSubagentDepth`, `maxConcurrentSubagents` raise | Runs | main: not raised, not cleared when automatic allows more (97-103) |
| `maxAgentsPerRun` raise or clear | Runs | main: not raised or removed (54) |
| `schedulesNearPlanLimit` on | (no control) | main: never turned on (104) |
| `requireTestsPass`, `testCommand` (the test gate) | Branches | never changed (106-107). Main runs the command in the finished copy before the merge and refuses a failing or empty command (`testGate.ts`) |
| `mainBranch` | Branches | never changed (55) |
| `keepFailedBranchesDays` | Branches | may be raised or cleared, never set where none or lowered (56-58) |
| `branchNamePattern`, `askBeforeStrongerModel` | Branches, Models | never changed (109-110). Turning "Ask before using a more capable model" **off** can raise spend |
| `Role.maxConcurrent`, `Role.knowledgeWrite` | Team tab | role limits survive a save from other surfaces (59-87) |
| `permissionMode` | Permissions | **No main guard in this file.** Renderer asks only for Skip all checks today; see 3.3 and open question 2 |
| Folder trust Allow | Permissions | the dialog and `setTrust` digest; renderer only asks once |
| Delete branch | Branches | confirm plus the `deleting` ref (key-repeat) |
| Discard branch, Remove OrgAI files, Forget engagement, Clear everything | Branches | confirm dialogs, all kept |
| Connection switch | Models | `RemapPreviewDialog` |

A change that can raise spend (Keep-going always a switch, the monthly meter, mode confirm, the move of staffing and run-size settings, `askBeforeStrongerModel`, anything in the Limits card) needs the Reviewer. Live provider behaviour of these settings is unverified (CLAUDE.md "UI overhaul runtime").

## 6. Copy

Strings from the boards (exact). A "differs" mark means the code's string is different; the code's string wins unless this page says otherwise.

| Where | Board string | Code today / note |
| --- | --- | --- |
| Nav label | the project's name | `Project: <name>` / `Engagement: <name>`; board wins |
| Panes | Basics, Models, Permissions, Spending limits, Runs, Branches | today Basics, Permissions, Spending limits, Branches or Maintenance; Models and Runs are new |
| Search | "Search project settings" | new |
| Card titles | Basics; Engagement plan; Context notes; Default connection for roles; Role models; Run staffing; Testing; How much the team asks you; In this mode; This folder’s own agent settings; Reference folders (read only); Allowed folders (read and change); Saved permission rules; Spent in December; Limits; Plan guard; How big a run can get; Keeping a run going; Team assistant; Housekeeping; Where work happens; Before anything reaches main; Report branches waiting; Org chart and setup; Danger zone | all exist except "Role models", "In this mode", "Keeping a run going", "Housekeeping", "Testing" as cards; "Where work happens" and "Before anything reaches main" exist on code projects |
| Tags | "Engagement only", "Development builds", "Subscription plans", "No control today" | design annotations (see 3.1) |
| Short labels | Kind; Name; Who or what it is for; Working directory; Project brief; Plan; Staffing; Goal; Review; Max subagent depth; Max concurrent subagents; Limit how many agents one run starts; Most agents in one run; Keep going until the plan is complete; Max automatic continues per run; Let runs message each other; Runs to keep; Main branch; Tests must pass; Test command; Keep branches of failed runs for; Branch name pattern; Finished copies on this computer | match the code |
| Differences | "Estimated-cost cap per run", "One day", "One month" | match; Goal and Review have no hint on the board but code has per-value hints (kept) |
| Differs | "Who or what it is for" tag; "Last reviewed 2 Dec" (Org chart row label); "Remove" (button); "Forget" (button); "Claude", "OpenAI Codex", "LiteLLM proxy", "Subscription · 4 models"; "Advanced", "Standard"; "Not reviewed yet" (folder row label) | code: "Org chart and setup" with "was updated <date>"; "Remove OrgAI files from repository"; "Forget this engagement…"; "Anthropic", "OpenAI", proxy name, kind badge; "Top", "Deep", "Everyday", "Fast"; the card title as the row label |
| Hints, shortened (SPEC 6f: one line) | Staffing "Automatic picks the model and effort for each step."; Plan guard "Uses the everyday tier past 80% of the weekly window."; Ask before using a more capable model "When a retry would use a stronger model than the role’s."; Add known items "Adds a short note when a message names an item you added."; Tests must pass "A failure stops the merge."; Keep branches "Then removed when OrgAI starts with no run working."; per-run cap "Blank or 0: no cap. An unknown price also stops the run." | longer strings in the code (see tables); take the board's, and put any clause that was cut behind "Learn more" or in the pane's hint area per SPEC 6f |
| Not in the code | "Edit on Team", the "Warn me at" line "“Warn me at” applies to every project, so it lives in app settings." with link "App settings", "41% of the $150 monthly limit", "Run as usual", "More options: never ask, plan only, skip all checks" (exists) | new copy |
| Unknown cost | "not priced" | The hero says "Not priced" or "at least"; never $0 |

Typographic apostrophes are curly on the boards (’) and straight in the code; use one set across the page (build decision; typography only).

## 7. Motion

From SPEC 14.4. The design uses the existing recipes and adds no token or keyframe.

| Pane | What moves | Recipe |
| --- | --- | --- |
| All | the pane body fades in with a 4 px rise when you pick a pane (only when the user picked it; first render and deep links do not animate, `SettingsPage.tsx:40-42,62`) | `motion-view` |
| Basics, Models, Runs | switch thumb slides with a small overshoot, track changes colour; "Saved" rises in beside the search, fades after 2 s | `switch`; `motion-enter`, `motion-exit` |
| Permissions | the selected outline fades from one tile to the other; a mode that asks less opens the confirm first; a removed rule fades out and the list closes up | `selection 100 ms`; `dialog`; `motion-exit` then `motion-collapse` |
| Spending limits | on a limit change the meter fills to its new share; "Saved" comes and goes; near the limit the meter turns amber at once, nothing blinks | `motion-draw-grow`; `instant` |
| Branches | a merged or discarded row fades out and the list closes up, the count changes; every danger action opens a confirm dialog first | `motion-exit`, `motion-collapse`; `dialog` |

Reduce motion (OS and the app's own setting) sets distances to 0 and durations to 0.01 ms. Do not add literal durations to a component stylesheet. Check with `e2e/motion.mjs` (`setReduceMotion`, `motionOff`) and add the six panes.

## 8. Accessibility

- One `nav` with `aria-label="Project settings"` in the board; keep `role="tablist"` (vertical) with `role="tab"`, `aria-selected`, roving tabindex and the pane as `role="tabpanel"` with `aria-labelledby` (`SettingsNav.tsx:47-83`, `SettingsPage.tsx:60-68`).
- The pane's heading: the board has no `h2` for the pane (the sentence is in the context row). Keep a visually quiet but focusable pane title (`tabIndex -1`, today `.settings-pane-title`, `focusPaneHeading` in `lib/settingsTarget.ts`) as the deep-link focus target, or move focus to the first card title. `e2e/permissions.mjs:428` waits for `.settings-pane-title`: update with the decision.
- Every `.og-switch` has `role="switch"` and `aria-checked` and an `aria-label` equal to its label (as in the reference markup); every input and select has `aria-label`. Hints are tied with `aria-describedby` (today `settingDescId`); keep.
- Mode tiles stay a native radio group (`role="radiogroup"`, `aria-label` "Permission mode"): the board draws buttons; keep radios so arrow keys and the pending-pick rules work.
- Folder and rule lists keep their sr-only live regions (`allowed-folder-announce`, `rules-ignored-status`) and focus return after add and remove.
- Meters need a text equal ("41% of the $150 monthly limit") and `role="img"` with `aria-label`; amber is not the only signal.
- Destructive buttons keep a text name; confirm dialogs focus Cancel first.
- "Saved" is a polite live region.
- Tags (`.og-cond`) are text, so a screen reader reads them.

## 9. Tests

e2e scripts that drive the project settings tab (all token-free, mock adapter) and what changes:

| Script | Uses (path:line) | Update |
| --- | --- | --- |
| `e2e/permissions.mjs` | tab names `getByRole('tab', { name, exact: true })` Basics, Spending limits, Permissions, Branches (`:498,504,522,612,651,703`); `settings-advanced` details and `setAdvanced` (`:432,539-545,684,730-745`); tab-stop counts (`:492-502`); `permissions-summary`, `permissions-summary-toggle`; `permission-mode-*`, `permission-bypass-confirm` (`:577`), `.perm-card-mode`; `project-path` (`:499`); `plan-guard-line`; `limit-*-input`; label "Stop at a share of the five-hour window (%)"; `team-assistant-select`; switch "Let runs message each other" (`:754`) | Remove the Advanced and disclosure sections, the "at most N tab stops at rest" and "only three number inputs visible" checks; route Team assistant and run messaging to the Runs tab; keep the rest |
| `e2e/project-connection.mjs` | Basics tab, `#settings-section-connection` (`:138-168`), `project-connection-option` (9) | Use the Models tab |
| `e2e/maintenance.mjs` | Branches tab (`:75,153,155`), `#settings-section-maintenance > .draft-box` (`:49`), `delete-branch`, `delete-branch-confirm`, `finished-copies-size`, `branch-rules-section`; calls `limits-checks.mjs` | Keep ids; relocate the notice selector if the wrapper changes |
| `e2e/limits-checks.mjs` | `limit-run-input`, `limit-day-input`, `limit-month-input`, `agents-per-run-switch`, `ask-stronger-switch` | Pane routing: agents-per-run on Runs, ask-stronger on Models |
| `e2e/folder-trust.mjs` | `#settings-section-permissions` (`:82`), `folder-trust-*` | None if the id stays |
| `e2e/engagement.mjs`, `engagement2.mjs`, `home-checks.mjs`, `knowledge-run.mjs`, `knowledge.mjs`, `usage-app.mjs`, `context-menus.mjs`, `seed-review.mjs` | `project-client*`, `engagement-plan-*`, `knowledge-auto-context` | None if ids stay |
| `e2e/connections.mjs` | `mock-adapter-toggle` | Models tab |
| `e2e/run-hold.mjs`, `e2e/self-help.mjs` | `limit-run-input`; self-help breadcrumbs "Project › <pane>" (`lib/settingsSearch.ts:31`) | New pane labels in the atlas and self-help text |
| `e2e/layout.mjs` | `.topbar-settings` among the header items (`:393`) | Remove the "Project settings" button from the list (SPEC 9 item 6) |
| `e2e/per-project.mjs`, `e2e/team-files.mjs`, `e2e/usage.mjs` | no project-settings selector found by grep (`usage.mjs` drives App settings only) | none |
| `e2e/motion.mjs` | | add the six panes |

Unit tests beside the code that must follow: `lib/settingsTarget.test.ts` and the atlas tests (new pane ids), `lib/settingsSearch` tests, `components/limits/limitCopy.test.ts` (kept), `lib/permissionWords.test.ts` (kept), `lib/roleStaffing` tests, `host/projectSaveGuard.test.ts`, `overhaulBoundary.test.ts` (main, unchanged). Add: pane id normalisation (`connection` maps to `models`, `teamAssistant` to `runs`); the monthly meter never shows 0% for unknown cost; Keep-going switch turns off and on; Delete branch key-repeat.

Selectors are updated in the same change (CLAUDE.md "UI overhaul renderer").

## 10. Done when

- [ ] Layout matches `../screens/Ps*.dark.jpg` and `.light.jpg` at 1440 px, and at 760 px the page is one column and the nav card a scrolling row, in dark and light.
- [ ] The nav has one group (the project's name) and six panes; no "App" group; the old four-pane menu and the old `.settings-*` classes are gone.
- [ ] Every row in 3.1 to 3.6 exists, each group is a card of setting rows (label, at most one line of hint, one control), and there are no "Advanced settings" disclosures.
- [ ] Every project setting in 3.7 is reachable; the five "No control today" fields are not shown as controls and their stored values survive a save.
- [ ] "Warn me at" has a home in App settings and the Limits pane links to it.
- [ ] Confirm dialogs unchanged: connection switch, Skip all checks, folder trust allow, Discard, Delete branch (with the key-repeat guard), Remove OrgAI files, Forget, Clear everything, plan discard and replace.
- [ ] Saves still go through `projects.save` with the whole project; the guards in section 5 are untouched.
- [ ] Unknown cost reads "Not priced" or a lower bound, never $0.
- [ ] Deep links land on the right pane and card, including `connection` (Models) and `teamAssistant` (Runs).
- [ ] Keyboard: nav arrows, mode radios, pending pick Enter, folder and rule add by Enter, dialogs trap and return focus. Reduced motion shows end states.
- [ ] `npm run typecheck`, the unit suite and the e2e scripts in section 9 pass with updated selectors; the Reviewer has read the changes that can raise spend or weaken a gate.

## 11. Not designed or not verified

Not designed: keep today's behaviour, place in the nearest group:

- Engagement plan view, edit mode, stale banner and all dialogs (Basics, Engagement plan card).
- Model-change notice stack (top of Models), connection banners, one-line connection state, proxy family notice, bridged note, model prices link (Models).
- Pending mode pick bar, "App default for new projects", rules-apply note, `MODE_MORE`, the folder-trust dialog and its states, the rules "ignored" list, rule kind chips and counts (Permissions).
- Plan guard line, "Already reached" hint (Spending limits).
- The engagement versions of Branches (Maintenance: engagement line, "Separate copies" or the opt-in label, Forget plus Clear everything, no branch rules).
- Report branch chips, subject, changed files, inline diff, the hint under the list, the empty line, the result notice (Branches).
- The `SaveIndicator` states and the error state.

Open questions for the owner or the build plan:

1. Mode tiles drop the exact mode name; the impl notes and `e2e/permissions.mjs` keep it. Keep as secondary text?
2. Confirm for every mode that asks less (board motion), or only Skip all checks as today?
3. What does the project settings search do? Reuse `SettingsSearch` over project hits?
4. Where does "Warn me at" live in App settings; and should the monthly meter read `projectSpend` or `usageOverview`?
5. Tags `.og-cond` in the live page; whether a hidden-until-on row ("Most agents in one run", Merge on a branch with no commits, the interview hint "Shown instead when there is none.") follows the board or the code; the Bypass chip wording.
6. Connection names and tier names (Claude / OpenAI Codex / Advanced vs Anthropic / OpenAI / Top, Deep, Everyday): one set for the whole app.
7. Wording and options for the five "No control today" settings.

Not verified (read from code only, not run): the old nav's sticky behaviour and widths; that `SettingsSearch`/`settingsSearch.ts` can be limited to project hits as described; that the `og-` stylesheet has a class for the `.og-banner`-style notices named here; the exact heights and the dark/light screenshots were looked at, but no pixel measurement was made; whether `usageOverview` and `projectSpend` agree for the current month; live-provider behaviour of any limit, staffing or test-gate change (CLAUDE.md: unverified); the board's `Saved` pill is a canvas helper in `source/p-motion.mjs` (the board draws it only inside the motion loop), so its permanent place is a build decision.
