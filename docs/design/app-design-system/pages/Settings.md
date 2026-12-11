# App settings (`SetGeneral`, `SetAppearance`, `SetTools`, `SetSkills`, `SetTemplates`, `SetAbout`, and the frame of `SetProviders`)

> The one frame every app settings pane shares (nav card, pane, context row with search, setting rows, galleries of tiles, the "Saved" note), then one part per pane: General, Appearance, Tools and services, Skills, Templates, About and updates. The AI providers pane and its three pop-ups are in `Providers.md`.

| | |
| --- | --- |
| Screens | `../screens/SetGeneral.dark.jpg`, `../screens/SetGeneral.light.jpg`, `../screens/SetAppearance.dark.jpg` / `.light.jpg`, `../screens/SetTools.dark.jpg` / `.light.jpg`, `../screens/SetSkills.dark.jpg` / `.light.jpg`, `../screens/SetTemplates.dark.jpg` / `.light.jpg`, `../screens/SetAbout.dark.jpg` / `.light.jpg` |
| Reference markup | `../reference/SetGeneral.html`, `SetAppearance.html`, `SetTools.html`, `SetSkills.html`, `SetTemplates.html`, `SetAbout.html` (and `SetProviders.html` for the frame) |
| Generator | `../source/p-settings.mjs` (panes), `../source/site.mjs` (`settings`, `setting`, `ctx`, `card`, `tile`), `../source/p-motion.mjs` (the "Saved" cue and the pane motion tables) |
| Replaces | `src/renderer/src/views/AppSettingsView.tsx` (the App half: lines 220-854), `components/settings/SettingsPage.tsx`, `SettingsNav.tsx`, `SettingsSection.tsx`, `SettingsCard.tsx`, `SettingsGallery.tsx`, `AppearanceSection.tsx`, `CanvasSection.tsx`, `GeneralSection.tsx`, `SettingsAdvanced.tsx`, the App panes' use of `components/layout/SaveIndicator.tsx` |
| Build stream | F8 Settings frame, then P13 App settings, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![General, dark](../screens/SetGeneral.dark.jpg)

Project settings (`PsBasics` to `PsBranches`) share this frame but are specified in their own page file. This file covers the frame for both, and the seven App panes. The nav card on the app boards lists only the seven App panes; the project panes are not in it (SPEC.md 6f: "no app settings on the project Settings tab").

## 1. What it replaces

These pages replace the existing App settings. Do not keep the old layout, classes or components beside the new ones.

Today (`src/renderer/src/views/AppSettingsView.tsx:220`, one component for both scopes):

- `SettingsPage` (`components/settings/SettingsPage.tsx:1-84`): a `.settings-scroll` with a left glass rail (`SettingsNav`, `role=tablist`, ids `settings-tab-<group>-<pane>`), a `tabpanel` holding a header (scope caption, `h2` pane title with `tabIndex=-1`, one-line description) and the pane's sections. Panes in `WIDE_PANES` (AI providers, Tools and services, Skills, Templates; `AppSettingsView.tsx:68`) use a wide column with a gallery and a detail panel on the right.
- A topbar with `h1` "Settings", `SettingsSearch` and `SaveIndicator` (`AppSettingsView.tsx:464-468`), shown only when not embedded in a project tab.
- Section chrome: `SettingsSection` (title, optional description and actions), `SettingsCard`, `SettingRow` (`components/ui/SettingRow.tsx`), `SettingsGallery` (tile list plus a detail panel), `SettingsAdvanced` (a closed `details` "Advanced settings" at the end of General and AI providers, state in `localStorage['orgai.settingsAdvanced.<pane>']`, `components/settings/SettingsAdvanced.tsx:7-70`).
- Pane list and descriptions: `lib/settingsMenu.ts:19-27` (`APP_MENU_PANES`). Pane ids are the atlas ids (`connections`, `mcp-library`, `skill-library`, `kit`, `about`, `general`, plus the renderer-only `appearance`).

What is deleted: the topbar search and save indicator layout, the scope caption and `h2` header above each pane (the context row sentence replaces it), the wide-column gallery-plus-detail layout (`SettingsGallery` detail panel, `WIDE_PANES`), the "Advanced settings" disclosure on the App panes, and the Appearance preview aside (`appearance-preview`, `AppearanceSection.tsx:250-284`) unless the owner asks for it back (see section 11).

What is kept as it is:

- `AppSettingsView`'s data flow: `window.orgai.settings.get()` / `set()`, `onSettingsChanged` merge (`mergePendingSettings`), the 350 ms debounce (`SAVE_DELAY_MS`, line 63) with `immediate` for switches and segmented controls, `trackSave`, the flush on leaving the view, the error line, `saveModelPrices`.
- Deep links: `takeAppSettingsSection`, the `orgai:settings-section` event, `appSettingsPaneFor`, `focusPaneHeading`, `scrollWithin`, `openSettingsAdvanced` (becomes a no-op once the disclosure is gone, so deep links into former Advanced sections must scroll to the section instead), `mcpFocus` "Open in library", `AppNavigateBanner`, `clearTeamOrigin` ("Back to Team").
- The tab semantics of the nav: `role=tablist` / `role=tab` / `tabpanel` and the test id `settings-tab-<group>-<pane>` (the e2e scripts call `getByRole('tab', { name: 'AI providers', exact: true })`, `e2e/connections.mjs:46`). The board draws plain links (`<a>`); build the nav as the existing tablist styled with `.og-setnav` and `.is-active`.
- The embedded mode: a project's Settings tab renders this frame with the project panes only (SPEC.md 6f); `AppSettingsView` no longer builds the "App" group when a project is passed.

## 2. Layout

Top bar (`.og-top`, 48 px): Back and Forward ghost buttons, then the page title "Settings" (`h1`). No buttons on the right (the old `SaveIndicator` leaves the top bar).

Context row (`.og-ctx`, min 44 px): `.og-sum` sentence (the pane description), `.og-search` (28 px, placeholder and `aria-label` "Search settings"), the "Saved" note (`.og-saved`, see below), then `.og-spacer` and at most one primary action on the right.

Page (`.og-page`, max 1320 px) with `.og-g` 12 columns, 16 px gutters: nav card in `.c3`, pane in `.c9` (`.og-stack`, gap 16). SPEC.md section 2 lists "3 + 9 for Settings" as an allowed row.

| Window width | What changes |
| --- | --- |
| 1440 px | nav 3 columns, pane 9 columns |
| 1100 px or less | spans of 3 become 6 and 9 becomes 12: nav card half width above the pane |
| 760 px or less | one column; `.og-setnav` becomes a horizontal scrolling row; controls 44 px; `.og-page` side padding 14 px |

The window is the app frame; `.og-main` is the one scroller. The board does not say whether the nav card stays in view while the pane scrolls: keep today's behaviour (section 11).

## 3. Elements (frame, shared by all panes)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Nav card | `.og-card.og-setnav.og-nav`, `aria-label="Settings"` | Seven entries: General, Appearance, AI providers, Tools and services, Skills, Templates, About and updates (`lib/settingsMenu.ts:19-27`) | `.is-active` on the open pane | Click or arrow keys select (existing tablist keys, `SettingsNav.tsx:47-96`); scrolls the pane to the top (`SettingsPage.tsx:61`); the picked pane gets `motion-view` |
| Context sentence | `.og-sum` | One sentence per pane (section 6) | none | Replaces the old `h2` + `settings-pane-sub` |
| Search | `.og-search` + `.og-input` | Settings search over `lib/settingsSearch.ts` hits (`SettingsSearch.tsx`) | empty, results list open, no match | Same behaviour as today: type to search, ArrowDown into the list, Enter picks, Escape clears; a hit calls `requestAppSettingsSection` / `requestProjectSettingsSection` |
| "Saved" note | `.og-saved` | The save status of the pane | idle (hidden), saving, saved, failed | Driven by the store's `saveStatus` (`SaveIndicator.tsx`). See "Saved note" below |
| Primary action | `.og-btn.is-primary` in `.og-ctx` | Per pane: AI providers "Add a provider", Tools and services "Add a service", Skills "Import" + "New skill"; none on General, Appearance, Templates, About | | Per pane |
| Settings card | `.og-card` with `.og-card-h` (`h2` title, optional count, at most one control) | One group of rows | | Title is `h2` inside the `tabpanel` |
| Setting row | `.og-setting` > left `div` (`.og-strong` label, optional `.og-hint`), right control | One setting: label, at most one line of hint, one control | disabled (dimmed, hint says why) | Min 52 px, hairline above all but the first; `.og-setting > :last-child` is 220 px wide for inputs and selects |
| Switch | `.og-switch`, `role=switch`, `aria-checked` | A boolean | on, off, disabled | Saves at once (`patch(..., true)`) |
| Segmented control | `.og-seg` | Two to five exclusive options | `.is-active` | Saves at once |
| Selector / select | `.og-select` (native) or `.og-sel` (menu, SPEC 13.1) | A list | | Choosing applies at once |
| Gallery card | `.og-card` > `.og-auto` (`--min: 220px`) of `.og-tile` | Tiles: name (`.og-strong`), status at the right, one `.og-hint` line, button row | hover lifts 2 px (`motion-lift`) | Replaces `SettingsGallery` and its detail panel |
| List card | `.og-card` > `.og-list` of `.og-row` | Presets, own tools, skills | | Row: title, meta, buttons at the right |
| Condition tag | `.og-cond` | "Engagement only", "Development builds" and so on on a project row | | Only used on project panes |

### Saved note

The board shows "Saved" rising in beside the search and fading out after two seconds (`../source/p-motion.mjs:37`, recipes `motion-enter` and `motion-exit`). The code today has three states (`components/layout/SaveIndicator.tsx:12-50`): "Saving…", "Saved HH:MM" and "Save failed: <message>". Keep all three: the board draws only the success word. The success text is "Saved" (the time stays in the `title`); the failure text stays "Save failed" with the message, and stays visible (not faded) until the next save. Keep `data-testid="save-indicator"`, `role="status"`, `aria-live="polite"`. Also keep the page-level `field-error` line for a failed `settings.set` (`AppSettingsView.tsx:490`) as a `.og-hint` error line above the first card.

## 4. Interactions (frame)

| Interaction | Behaviour | Status |
| --- | --- | --- |
| Pick a pane | `setPane(id)`; the pane body fades in with a 4 px rise (`motion-view`) only for a user pick, not for first render or deep links (`SettingsPage.tsx:46-61`) | Exists |
| Deep link to a section | `takeAppSettingsSection()` opens the pane that holds it and scrolls to the section (retries at 350 ms and 900 ms) | Exists (`AppSettingsView.tsx:263-316`) |
| Edit a setting | `patch(partial, immediate)` merges into `pending`, shows "Saving", flushes after 350 ms or at once for switches and segmented controls, then `auth.status()` | Exists (`AppSettingsView.tsx:404-415`) |
| Another window changes a setting | `onSettingsChanged` follows it unless there is an unsaved edit, then merges only the changed keys | Exists |
| Leave the view | pending save flushes | Exists |
| Search | see table above | Exists |
| Keyboard in the nav | ArrowUp / ArrowDown / Home / End move between tabs | Exists (`SettingsNav.tsx`) |

Not changed: nothing in the settings IPC.

## 5. New functionality (frame)

- The pane sentence for every pane is now shown in the context row. Five panes have no description in `lib/settingsMenu.ts`; the board supplies one for each (section 6). Renderer only.
- Primary actions in the context row (AI providers, Tools and services, Skills) are new placements. See each part for what they call.
- Settings search placement in the context row: renderer only.

## 6. Copy (frame)

| Item | Board | Code today | Use |
| --- | --- | --- | --- |
| Page title | Settings | Settings (`AppSettingsView.tsx:466`) | Settings |
| Search placeholder | Search settings | Search settings (`SettingsSearch.tsx:95`) | Search settings |
| Nav entries | General, Appearance, AI providers, Tools and services, Skills, Templates, About and updates | same (`settingsMenu.ts`) | same |
| General sentence | How OrgAI behaves on this computer. | none | board |
| Appearance sentence | Colour, text and how the canvas is drawn. | none | board |
| AI providers sentence | Where your agents' models come from. | none | board |
| Tools and services sentence | What your agents can reach outside the project folder. | What teams can reach beyond the project folder. | code (flag; the board sentence is better English for agents but the code string is current copy) |
| Skills sentence | Written instructions an agent loads when a task calls for them. | none | board |
| Templates sentence | Teams you can start a project from. | Reusable teams and kits to share them. | code, because the pane also holds the practice kit (flag) |
| About sentence | Version, help and reporting a problem. | none | board |

## 7. Motion

From SPEC.md 14.4 (Settings · General, Appearance and each pane): the pane body fades in with a 4 px rise when a pane is picked (`motion-view`); a switch's thumb slides with a small overshoot and the track changes colour (`switch`); "Saved" rises in beside the search and fades out after two seconds (`motion-enter`, `motion-exit`); tiles lift 2 px on hover (`motion-lift`). Reduced motion and the app's "no motion" state stop all of it; the end state is shown at once.

## 8. Accessibility

- Nav: keep `role=tablist` with `aria-orientation=vertical`, `role=tab`, `aria-selected`, `aria-controls` the one `tabpanel`; the panel is `aria-labelledby` the selected tab (`SettingsNav.tsx:47-96`, `SettingsPage.tsx:66-74`). The reference draws `<a>`; the tab roles win because e2e and screen reader behaviour depend on them.
- The first element after a deep link takes focus: the pane's heading (`focusPaneHeading`) or the section title. With the `h2` pane title gone, the focus target becomes the pane's first card `h2` or the `.og-sum` sentence given `tabIndex=-1`; keep `id="app-settings-pane-title"`-style id on whatever replaces it.
- Every switch and control has an `aria-label` (the reference carries them) and `aria-describedby` to its hint (`settingDescId`).
- "Saved" and "Saving" live in one polite `role=status` region.
- The search list is a labelled listbox ("Matching settings") with a polite result count (`SettingsSearch.tsx:109-122`).

## 9. Tests

Scripts that drive the frame: `e2e/layout.mjs` (opens settings from the sidebar), `e2e/connections.mjs` (tab names at line 58, tab clicks, `settings-advanced`), `e2e/menu.mjs`, `e2e/updates.mjs`, `e2e/connectors.mjs`, `e2e/skills.mjs`, `e2e/presets.mjs`, `e2e/install-row.mjs`, `e2e/secrets-notices.mjs`, `e2e/canvas.mjs` and `e2e/assistants.mjs` (which write the appearance through `settings:set`, not through the pane). `e2e/lib.mjs:890` `openAppSettings`.

Selectors that change in the same PR:

- `[data-testid=settings-advanced][data-pane=app-general]` and `[data-pane=app-connections]` (disclosure removed): `e2e/connections.mjs:19-20, 95-97, 169, 205-206`, `e2e/install-row.mjs:115`. Replace with the new card ids.
- Anything that expects `appsettings-section-*` ids: keep the ids on the new cards where the card survives (`appsettings-section-connections`, `-mcp-library`, `-connectors`, `-about`, `-updates`, `-help`, `-running`, `-this-computer`, `appsettings-section-about-you`, `new-projects-section`).
- `data-testid="settings-search"`, `settings-search-input`, `settings-search-hit`, `save-indicator`, `settings-tab-app-<pane>` stay.

Unit tests beside the components: `lib/settingsSearch.ts`, `lib/settingsMenu.ts`, `lib/settingsMerge` (existing, unchanged).

## 10. Done when

- [ ] At 1440 px and 760 px, dark and light, the frame matches the screenshots: nav card left, cards right, context row with sentence and search.
- [ ] Every element in section 3 is present; every interaction in section 4 works.
- [ ] No `settings-layout`, `settings-nav`, `settings-pane-head`, `SettingsAdvanced` or gallery detail panel remains.
- [ ] The e2e scripts above pass with updated selectors; `npm run typecheck` is clean.

## 11. Not designed or not verified

- The board draws no failure state for "Saved". Keep "Save failed: <message>" (section 3).
- The board does not show whether the nav card sticks while the pane scrolls. Today the rail is a `.settings-scroll` child; unverified whether it stays in view (`SettingsNav` CSS not read). Keep today's behaviour.
- The Appearance live preview panel (`appearance-preview`) is not on the board. Not designed: keep as a card in the Appearance pane (part 2), or drop it with the owner's yes.
- The board's nav has no project group. In the project Settings tab the nav shows the project's six panes only (SPEC.md 6f).
- Pane sentences for Tools and Templates differ from the code (section 6). Owner to confirm.

---

# Part 1: General (`SetGeneral`)

![General, light](../screens/SetGeneral.light.jpg)

Reference `../reference/SetGeneral.html`. Generator `../source/p-settings.mjs:16-33`. Replaces the `general` branch of `AppSettingsView.tsx:495-854` and `components/settings/GeneralSection.tsx`.

## P1.1 Layout

Context row: sentence "How OrgAI behaves on this computer." and search; no primary action. Pane cards in this order: About you, Notifications, New projects start with, Advanced. The code has two more groups the board does not draw (While OrgAI runs, On this computer); they are placed per the table below.

## P1.2 Elements and every setting the code has today

| Group | Setting | Board | Code today (path:line) | Control | Saves via | Place |
| --- | --- | --- | --- | --- | --- | --- |
| About you | Your name | "Your name" / "Greets you on Home. Stays on this computer." text input | `DisplayNameRow`, `AppSettingsView.tsx:154-213`, `data-testid=display-name-input`, max `DISPLAY_NAME_MAX_CHARS`, saves on blur and Enter through `saveDisplayName` (not the debounce), inline error `display-name-error` (`NAME_REFUSED`, `NAME_NOT_SAVED`) | `.og-input` 220 px | `saveDisplayName` | Designed. Keep the error line under the input |
| Notifications | Show notifications (master) | Switch in the card header, "Show notifications" | `AppSettingsView.tsx:505`, `notifications-switch`; description changes to "Off. Your choices below are kept for when you turn it on." when off | Switch | `patch({ notifications }, true)` | Designed |
| Notifications | An agent needs approval | "An agent needs approval" | "When an agent needs approval" + hint "A permission, rule or tool install is waiting." `notifyApprovals-switch` | Switch | `patch` | Designed; use the code's label and keep its hint (one line) |
| Notifications | A team asks me something | same | "When a team asks me something" + hint "A question, a proposal or a review is waiting, or a plan is blocked." `notifyQuestions-switch` | Switch | `patch` | Designed (code label) |
| Notifications | The team replies and waits for me | same | "When the team replies and waits for me" + hint "The run is not done." `notifyTurnEnded-switch` | Switch | `patch` | Designed (code label) |
| Notifications | A usage limit pauses a run | same | "When a usage limit pauses a run" + "It continues at the reset." `notifyUsageLimit-switch` | Switch | `patch` | Designed (code label) |
| Notifications | A run finishes or fails | one row | two settings: "When a run finishes" (`notifyRunFinished-switch`) and "When a run fails" (`notifyRunFailed-switch`) | Two switches | `patch` | The board merges two settings into one row. Keep two rows (two stored values, `e2e/connections.mjs` reads `notifyRunFinished-switch`). Flag |
| Notifications | A schedule finds something | same | "When a schedule finds something" + "Quiet when there is nothing to report." `notifyScheduleFindings-switch` | Switch | `patch` | Designed (code label) |
| Notifications | Play a sound | "Play a sound" | + "A chime when a decision is waiting on you." `play-sound-switch` | Switch | `patch({ playSound })` | Designed |
| Notifications | Per-kind rows when master is off | not drawn | Rows stay visible, checked state kept, `disabled` when master is off (`AppSettingsView.tsx:~520-555`) | | | Not designed: keep (dim and disable) |
| While OrgAI runs | Open OrgAI when I sign in | not drawn | `open-at-login-switch`, hint "So schedules can run unattended." or "Installed Windows or macOS app only."; disabled unless packaged on win32/darwin (`loginCapable`) | Switch | `patch({ openAtLogin })` | Not designed: keep, place in a card "While OrgAI runs" after Notifications |
| While OrgAI runs | When I close the window | not drawn | `SegmentedControl` Keep running / Quit, hint "Keep running hides the window while runs or schedules are live. Quit still asks first during a run." | `.og-seg` | `patch({ closeBehavior }, true)` | Not designed: keep, same card |
| While OrgAI runs | Keep the computer awake during runs | not drawn | `keep-awake-switch` | Switch | `patch({ keepAwakeDuringRuns })` | Not designed: keep, same card |
| New projects start with | AI provider | `select` "AI provider" (Claude, OpenAI Codex) | code shows the effective default name (`default-provider-name`) and a "Change" button (`default-provider-change`) that opens the AI providers pane (`AppSettingsView.tsx:640`); the real change is `connections.setDefault` from a provider card ("Use for new projects") | `.og-select` | `useAppStore.setDefaultConnection(id or null)` (calls `connections:setDefault`) | Designed as a selector. Build: options are the connected providers and proxies plus "Automatic" (null); a refusal ("<Name> is not connected…") shows as a one-line error under the row (`connection-default-error` today). Two places set the same value (here and the provider pop-up's New projects group): they read the one store value. Renderer only. Hint: "Default for Chat, helpers and new projects." (code string, kept). Flag in section P1.5 |
| New projects start with | How much the team asks | `select` "Permission mode" | `default-mode-select`, label `SETTINGS_COPY.permissionMode.label`, hint = `PERMISSION_MODE_TRADEOFF[mode]`, options `PERMISSION_MODE_OPTIONS` titled by `permissionTitle` | `.og-select` | `patch({ defaultPermissionMode })` | Designed. Board shows 2 sample options; build lists every option in `PERMISSION_MODE_OPTIONS`. Code label for the row title |
| New projects start with | Card description "Projects can override these." | not drawn | card description under the title (`new-projects-section`) | | | Not designed: keep as the card's one hint line |
| Advanced | Assistant models | "Assistant models" / "Chat and the two helpers." + `Choose` button | Four selects: Setup model, Tools helper model, Skills helper model, Chat model (`modelSelect`, `AppSettingsView.tsx:678-730`, test ids `setup-model-row-select`, `mcp-assist-model-row-select`, `skill-assist-model-row-select`, `quick-run-model-row-select`) and the note `assistant-models-note` ("Chat and helpers run on <default provider>, the default provider. Setup uses each project's provider.") | Button opens a pop-up | `patch({ setupModel / mcpAssistModel / skillAssistModel / quickRunModel })` | Board draws a single `Choose` button. Not designed: what it opens. Build: an `.og-dialog` pop-up with the four `ModelSelect` rows and the note, closed by Done. New renderer composition, no new IPC |
| Advanced | Orchestrator starting tier, Report starting tier | not drawn | "New projects (advanced)", `default-root-model-row-select`, `default-report-model-row-select` | `ModelSelect` | `patch({ defaultRootModel / defaultReportModel })` | Not designed: keep, as two rows in the Advanced card (or in the same pop-up as Assistant models) |
| Advanced | Data folder | "Data folder" with the path as hint and an `Open` button | "Where OrgAI keeps its data" / "Run history, settings and knowledge." path in mono, `CopyButton` "Copy data folder path", button "Open folder" (`app.openPath`) | `.og-btn.is-sm` | `window.orgai.app.openPath` | Designed. Keep the Copy button (not on board) and the error line when `openPath` returns text |
| Advanced | orgai command (Terminal) | not in General | `CliCommandRow` in "On this computer" (`AppSettingsView.tsx:656`) | | | Moves to About and updates (the board puts "Terminal command" there). See Part 6 |
| (project-owned) | Warn me at (`spendWarnPercent`) | not drawn on any App board; the project Limits board says "“Warn me at” applies to every project, so it lives in app settings" and links to General | `SpendWarnRow` in `LimitsSection.tsx:124-175`: select Off / 80 / 90 / … "% of a limit" | select | `settings.set({ spendWarnPercent })` | Not designed: keep. Place a card "Spending" in General after New projects start with, with this one row (label "Warn me at", same options, same error handling). Needed because the project pane's link points here |
| (hidden) | `defaultMaxBudgetUsd`, `defaultKeepRuns`, `defaultIsolateWriters`, `defaultAutoContinue`, `defaultMaxAutoContinues`, `schedulesPaused`, `dateFormat` | | exist in `AppSettings` (`src/shared/types.ts:2104-2246`); no App settings control found | | | None in the App pane today. Not designed: no change |

## P1.3 Interactions

| Interaction | Behaviour | Status |
| --- | --- | --- |
| Name edit | commit on blur or Enter, `saveDisplayName`; refused text shows `NAME_REFUSED`; save error shows `NAME_NOT_SAVED Try again.`; never logged | Exists |
| Notification switches | `patch({ key: v }, true)` | Exists |
| Master off | per-kind switches disabled, values kept, describedBy points at the master hint | Exists |
| Open-at-login | only when `appInfo.packaged` on win32/darwin | Exists |
| Provider select | `setDefaultConnection`; announce through the live region (`defaultChangeAnnouncement`) | Changed (was a Change button that navigated) |
| Assistant models Choose | opens the pop-up | New |
| Open folder / Copy | `app.openPath`, `CopyButton` | Exists |

## P1.4 Copy

Use the code's label and hint strings in the table above. Board strings that differ ("An agent needs approval" against "When an agent needs approval") are flagged; the rule is the code's label wins because SPEC.md lists no rename. If the owner prefers the board's shorter labels, change `AppSettingsView.tsx` titles only.

## P1.5 Open items

- AI provider selector in General against "Change" button: the board draws a selector; the code navigates. Chosen design: selector (renderer only). Confirm with the owner.
- Two notification rows merged on the board: kept as two.
- Warn me at: no home on the App boards; placed in General (section P1.2).
- "While OrgAI runs" card and the Spending card are additions to the board's card list.

## P1.6 Tests

`e2e/connections.mjs` (lines 103-170: `new-projects-section`, `default-mode-select`, `assistant-models-note`, `setup-model-row-select`, General Advanced open state, `notifications-switch`, `notifyTurnEnded-switch`), `e2e/install-row.mjs` (Terminal row moves), `e2e/menu.mjs`. `default-provider-change` is deleted; update any test that clicks it.

---

# Part 2: Appearance (`SetAppearance`)

![Appearance, dark](../screens/SetAppearance.dark.jpg)

Reference `../reference/SetAppearance.html`. Generator `../source/p-settings.mjs:35-58`. Replaces `components/settings/AppearanceSection.tsx`, `CanvasSection.tsx` (the `appearance` pane, `AppSettingsView.tsx:734-739`), `components/canvas/CanvasPresentationChoices.tsx` placement and the gallery-with-detail layout of canvas styles.

## P2.1 Layout

Sentence "Colour, text and how the canvas is drawn." Three cards: Colour, Panels and text, Canvas. Saves through `patchAppearance` (`AppSettingsView.tsx:429`): applies at once with `setAppearance(next)` and saves immediately.

## P2.2 Settings and where they sit

| Group | Setting | Board | Code today | Place |
| --- | --- | --- | --- | --- |
| Colour | Colour mode | `.og-seg` System, Dark, Light | `MODES` dark ("Default"), light, system labelled "Match my computer"; three cards with a drawn mini window (`AppearanceSection.tsx:25-28, 86-119`), `data-testid=theme-mode-cards`, `ThemeMode` `dark|light|system` | Designed as a segmented row. Labels: code's "Match my computer" wins over "System" (flag); order: board order System, Dark, Light |
| Colour | Accent colour | five swatch buttons plus "Custom" | swatch presets (`accent-swatches`, `aria-pressed`), "Custom colour" button revealing a hex input `accent-hex` (`AppearanceSection.tsx:120-182`), hint "Working, waiting and done keep their own colours." Default `#7c5cff` | Designed. Keep the hex input and validation reached from Custom, keep the hint |
| Colour | Motion | `.og-seg` System, On, Reduced | `reduceMotion: 'system' | 'on'`; labels "Match my computer" and "Always reduce"; hint "Reduced drops ambient movement. Your computer's reduce-motion setting always wins." (`AppearanceSection.tsx:31-34, 186-190`). `noMotion` exists in `AppearanceSettings` but no control sets it in this pane | Board has three options; the type has two. Build the two the code has (labels "Match my computer", "Always reduce"). Board's "On" would need a new value that forces full motion against the OS setting, which the hint forbids: not built. Owner decision |
| Panels and text | See-through panels | switch | `appearance-glass-switch`, `glass` | Designed |
| Panels and text | Text size | `.og-seg` Small, Default, Large | same three | Designed |
| Panels and text | Spacing | `.og-seg` Compact, Default, Roomy | `density: 'comfortable' | 'compact'`, labels "Comfortable", "Compact" | Board adds "Roomy" (not in the type). Build the two the code has (labels "Comfortable", "Compact"). Needs shared types if the owner wants Roomy |
| Panels and text | Activity dots in the sidebar | switch | `appearance-dots-switch`, `sidebarActivityDots` | Designed |
| Panels and text | Open new files beside the chat | switch | `setting-open-outputs-beside-chat`, `openOutputsBesideChat` | Designed |
| Canvas | Agents as | `.og-seg` Org chart, Office, Factory | `canvas.presentation` `graph|pocket-office|factory-floor`, shown as three thumbnail radio cards "Graph / Pocket Office / Factory Floor" with descriptions (`CanvasPresentationChoices.tsx:72-80`, `PRESENTATION_OPTIONS`, `lib/canvasSettings.ts:8-12`), test ids `canvas-presentation`, `canvas-presentation-<value>` | Designed as a segmented row. Labels: code's "Graph / Pocket Office / Factory Floor" (names used in CLAUDE.md and elsewhere); board's "Org chart / Office / Factory" is a rename not in SPEC.md: flag |
| Canvas | Scene palette (Color, Neutral, Green) | not drawn | shown when presentation is Pocket Office or Factory Floor (`usesScenePalette`), thumbnails, `canvas-scene-palette`, `canvas-office-palette-<value>` | Not designed: keep, shown as a row "Scene colours" `.og-seg` (Color, Neutral, Green) under "Agents as" when it applies |
| Canvas | Background | select Dots, Grid, Blueprint, Paper, None | nine patterns: Dots, Grid, None, Blueprint, Paper, Isometric, Circuit, Terminal, Starfield; `canvas-backdrop-select`; hint "Moves and zooms with the canvas." | Designed as a select; list all nine |
| Canvas | Layout | `.og-seg` Top to bottom, Left to right | three: Top down, Left to right, Radial (`canvas-layout`) | Designed; keep Radial. Code's label "Top down" (board "Top to bottom": flag) |
| Canvas | Lines | not drawn | `canvas.edges` Curved, Right angle, Straight (`canvas-edges`), hint "In the radial layout, right angles draw straight." | Not designed: keep as a row in the Canvas card |
| Canvas | Agent drawing (node style) | not drawn (the board's "Agents as" is the presentation) | `canvas.nodeStyle`: Cards, Name tags, Stations, Honeycomb (`canvas-node-style`), hint "Smaller styles fit more agents. Details move to the tooltip and side panel." Row title today is also "Agents as" | Not designed: keep as a row. Rename its title (suggest "Agent cards" or "Agent drawing") so it does not clash with the board's "Agents as"; shown only when the presentation is Graph. Flag |
| Canvas | Graph styles gallery, Customise disclosure | not drawn | `CanvasPresetGroup` gallery "Graph styles", `canvas-preset`, `canvas-customise` toggle (remembered in localStorage `CUSTOMISE_KEY`) | Not designed: keep. Place the preset gallery as a tile card "Graph styles" under the Canvas card, shown for Graph only. Whether the board's rows replace the Customise disclosure (the rows are exactly its contents) is an owner question; recommended: show the rows directly (no disclosure) and keep the preset tiles above them |
| Canvas | Accent tint | switch | `canvas-tint` | Designed |
| Canvas | Minimap | switch | `canvas-minimap`, hint "Hidden when the canvas is short." | Designed |
| Canvas | Live preview of the canvas | not drawn | `CanvasPreview` (`canvas-preview`) beside the section, plus `canvas-announce` live text | Not designed: keep as a preview tile at the top of the Canvas card |
| Canvas | Card description "Applies across the app, including Live and Team." | not drawn | `CanvasSection.tsx:94` | Keep as the card's hint line |
| Appearance | Colour preview panel (Orchestrator, Working / Waiting / Done, Approve) | not drawn | `appearance-preview` aside | Not designed: keep as a small preview tile at the end of the Colour card, or drop with the owner's yes |

## P2.3 Interactions

All through `patchAppearance` which calls `setAppearance(next)` (applies to `<html>` now) and `patch({ appearance }, true)`. Choosing a canvas style, presentation or palette announces through the polite `canvas-announce` region (`canvasAnnouncement`, `canvas-announce`). Status: Exists, Changed only in layout.

## P2.4 Tests

`e2e/canvas.mjs` and `e2e/canvas-drawer.mjs` write the appearance through `settings:set` and read canvas behaviour; selectors for the pane itself: `theme-mode-cards`, `canvas-section`, `canvas-preset`, `canvas-customise`, `canvas-backdrop-select`, `canvas-layout`, `canvas-edges`, `canvas-node-style`, `canvas-tint`, `canvas-minimap`, `canvas-preview`, `canvas-announce`, `canvas-presentation-*`, `canvas-office-palette-*`. Update the ones whose element type changes (radio cards to `.og-seg`): `theme-mode-cards`, `canvas-presentation-*`, `canvas-office-palette-*`. `e2e/pocket-office.mjs`, `e2e/office.mjs`, `e2e/factory-floor.mjs` read the same presentation setting: check their selectors.

## P2.5 Open items

Motion third option, Spacing third option, "Agents as" naming, and whether to keep the colour preview panel and the graph preset gallery. Each flagged above.

---

# Part 3: Tools and services (`SetTools`)

![Tools and services, dark](../screens/SetTools.dark.jpg)

Reference `../reference/SetTools.html`. Generator `../source/p-settings.mjs:80-96`. Replaces the `mcp-library` branch: `components/connectors/ToolsPane.tsx` (gallery, presets, custom servers), `ConnectorGallery.tsx`, `ConnectorTile.tsx`'s layout, `SettingsGallery` use, the section chrome of `PresetsSection.tsx` and `mcp/McpLibrarySection.tsx`. The connector dialog, preset form and MCP server form (`ConnectorDialog.tsx`, `ConnectorDetail.tsx`, `PresetForm.tsx`, `mcp/McpServerForm.tsx`, `RegistryDialog.tsx`, `McpAssistDialog`) are not on the board: Not designed, keep, restyled as `.og-dialog`.

## P3.1 Layout

Context row: sentence, search, primary "Add a service". Cards: Services (gallery of tiles, count absent, link "Ask the Tools helper" at the right), Your presets (count 2, "New preset"), Your own tools (count, "Add a server").

## P3.2 Elements and mapping

| Element | Board | Code today | Place |
| --- | --- | --- | --- |
| Primary "Add a service" | `.og-btn.is-primary` | no equivalent in App settings. `AddServiceDialog` exists but is opened from a project's Team catalog and role access (`mcp/McpSection.tsx:353`, `team/CapabilityChooser.tsx:438`), per role | New. Build: scrolls to the Services card and focuses its search `connector-search` (the same effect as `goToCustomServers`, `ConnectorGallery.tsx:23-27`). Owner to confirm. Renderer only |
| Services card tiles | name, status ("Connected" / "Not connected"), one line, a `Manage` or `Connect` button | `ConnectorTile.tsx`: logo, name, "Yours" or "From a kit" badge (`CustomBadge`), ease badge (No sign-in, Sign in, Add token, Own app) or state chip with the account, description, one button from `tileAction` (`lib/connectors.ts:206`): Manage, Finish setup, Fix, Sign in, Add, Add token, Set up. Test ids `connector-tile`, `connector-action`, `connector-state`, `connector-ease` | Designed as a tile. Tile status uses the state chip; action label comes from `tileAction`, not "Connect" (board label is sample). Keep the badges |
| Services card controls | none (a link) | `connector-search` ("Search by name or what it does"), filter chips All, Connected, Yours, Easy sign-in, per category (`connector-filter`), group titles by ease with counts (`connector-group`), results count (`connector-results-count`), empty state with "Clear search" and "Add a custom server" (`connector-empty`, `connector-empty-custom`), "Back to Team" (`back-to-team`), error banner with Retry, loading skeleton | Not designed: keep. Place the search and chips in the card's top row, groups as `.og-group` headers inside the tile grid. The board's context-row search is the settings search, not this one (two searches: label them "Search settings" and "Search services") |
| Services card link | "Ask the Tools helper" (`ToolsHelper`) | button "Ask the Tools helper" (`mcp-library-assist`, `openAssistant('harness', { fresh: true })`) with title and cost line "The Tools helper sets a tool up with you. It uses <model> and counts toward your usage." (`mcp-library-assist-cost`) and a banner while a helper run is open (`mcp-library-assist-banner`) | Designed as a link in the Services card; keep the cost line and banner. The code button in "Your own tools" is removed (say it once) |
| Your presets rows | title, "services · used by N projects", `Edit` | `PresetsSection.tsx`: row with name, description, state badge (Connected, Not added, chip), `preset-edit` "Edit", a ⋯ menu (`preset-more`: Duplicate `preset-duplicate`, Remove `preset-remove`), "New preset" (`preset-add`, disabled at the cap by `canAddPreset`), empty state `presets-empty`, error `presets-error`. Card description "Services you describe once. Shown as tiles and shared in your practice kit without secrets." | Designed (rows, Edit). Not designed: keep the ⋯ menu, the cap, the badge, the empty and error states. "used by N projects" is not in the row today: unverified source (the connector info has `usedBy`?), mark as new only if a source exists; otherwise show today's description |
| Your own tools rows | name, "Local command · 4 tools", status, `Edit` | `McpLibrarySection.tsx`: name, transport badge (`transportWords`), `SourceBadge`, "Secrets per project", "Not used by any project" or the used-by list (`mcp-used-by`), `mcp-test` "Test" (with "Testing" and "Stop waiting"), ⋯ menu (`More actions for <name>`: Edit, Remove authorization `mcp-library-revoke`, Remove), unreadable secrets note, secret env clash warning | Designed (row); keep Test, the menu, the used-by list, the clash and unreadable-secret notes |
| Your own tools card actions | `Add a server` | three buttons: "Add manually" (`mcp-library-add-manual`), "Ask the Tools helper", "Browse community tools (unverified)" (`mcp-library-add-registry`, opens `RegistryDialog`) | One control per card header (SPEC 3). Keep "Add manually" as the header button (board label "Add a server" is a rename not listed in SPEC: code label wins, flag) and move "Browse community tools (unverified)" into the card as a ghost text link at its foot; "Ask the Tools helper" is in the Services card |
| Card title | "Your own tools" | "Your own tools (advanced)", description "For a tool not in the list above. Set up once, usable by any project." | Board title; keep the description as the hint |

## P3.3 Interactions

All Exists, per the code paths above: tile action opens `ConnectorDialog` (sign-in, token, own app; `connectors.mjs` drives it), preset edit opens `PresetForm`, "Add manually" opens `McpServerForm`, registry opens `RegistryDialog`, assistant opens through `useAppStore.openAssistant`. Deep links keep working: `requestConnectorTarget` highlights a tile (`takeConnectorTarget`), `mcpFocus` "Open in library" scrolls to the entry, `goToCustomServers`.

## P3.4 New functionality

"Add a service" action only (section P3.2). Renderer only.

## P3.5 Tests

`e2e/connectors.mjs`, `e2e/presets.mjs`, `e2e/connections.mjs` (catalog), `e2e/secrets-notices.mjs` (the unreadable-secret note). Selectors to check: `connector-tile`, `connector-action`, `connector-search`, `connector-filter`, `connector-group`, `connector-detail`, `connector-dialog`, `presets-section`, `preset-row`, `preset-add`, `preset-edit`, `preset-more`, `mcp-library-section`, `mcp-library-add-manual`, `mcp-library-assist`, `mcp-library-add-registry`, `mcp-test`, `connectors-section`. The gallery detail panel (`connector-detail`, `providers-gallery-detail`) is removed by the gallery redesign: check `connectors.mjs` for the detail panel; the detail content moves into the connector dialog.

## P3.6 Open items

- Where the connector detail panel goes (today a side panel in `SettingsGallery`). Not designed. Recommended: the existing `ConnectorDialog`.
- "Add a service" behaviour (above).
- The board draws four sample services; the real list comes from the connector catalog.

---

# Part 4: Skills (`SetSkills`)

![Skills, dark](../screens/SetSkills.dark.jpg)

Reference `../reference/SetSkills.html`. Generator `../source/p-settings.mjs:98-105`. Replaces `components/skills/SkillLibrarySection.tsx` layout (`SettingsGallery` with detail) and the "Add more" tile.

## P4.1 Layout

Context row: sentence, search, `Import` (secondary) and `New skill` (primary). One list card "Your skills" with count and a link "Ask the Skills helper".

## P4.2 Elements and mapping

| Element | Board | Code today | Place |
| --- | --- | --- | --- |
| New skill | primary | `skill-library-new`, opens the form modal (`skill-library-form`: Name, Description, Instructions) | Designed |
| Import | secondary `Import` | "Add from folder" (`skill-library-add-folder`, `addFolder`, picks a folder that holds a SKILL.md). `ImportSkillsDialog` (agent import) opens only from the Team catalog (`team/CapabilityChooser.tsx:461`) | Designed; the button runs `addFolder` (code label "Add from folder" wins over "Import", flag) |
| Ask the Skills helper | link in the card header | ghost button (`skill-library-helper`, `openAssistant('skills', { fresh: true })`) | Designed |
| Row | title, "Used by Orchestrator and Writer · edited 2 Dec", `Edit` | gallery tile: name, tag "<source> · N files", clamped description, status ("Used in N projects" / "Not used yet" / elevated-script warning `skillElevatedHint`), test id `skill-library-row` | Designed as a row; meta line keeps today's facts (source, files, used in, script warning). "edited <date>" is not in the code's tile: unverified, show only if the entry carries a date |
| Search and filters | none drawn | gallery search "Search N skills", filters In use / Not used yet | Not designed: keep, as a search field and two chips in the card's top row |
| "Write a skill" dashed tile and "You will need" empty state | not drawn | `NEW_TILE`, empty state "No skills yet" with buttons | Not designed: keep the empty state as one muted line with New skill and Add from folder |
| Detail panel | not drawn | side panel: instructions preview (`skill-library-preview`, first characters, cut note), "Projects and roles that use it", Edit, Remove (`skill-library-remove`, with confirmation), "Ask the Skills helper to improve it" | Not designed: keep. Recommended: row click opens the detail as an `.og-dialog`; Edit and Remove inside. Owner to confirm |

## P4.3 Interactions

All Exists (`SkillLibrarySection.tsx`). The skill text is untrusted (CLAUDE.md): names, descriptions and instructions render as plain text. Remove keeps its confirmation. Edit with unsaved changes asks before closing (`requestClose`).

## P4.4 Tests

`e2e/skills.mjs`: `skill-library`, `skill-library-new`, `skill-library-row`, `skill-gallery`, `skill-library-detail`, `skill-library-form`, `skill-library-remove`, `skill-library-badge`. `skill-gallery` and `skill-library-detail` change with the gallery.

## P4.5 Open items

Import label, detail home, "edited" date source.

---

# Part 5: Templates (`SetTemplates`)

![Templates, dark](../screens/SetTemplates.dark.jpg)

Reference `../reference/SetTemplates.html`. Generator `../source/p-settings.mjs:107-117`. Replaces `components/templates/TemplatesSection.tsx` and `components/kit/KitSection.tsx` layout.

## P5.1 Layout

No primary action. Card "Team templates" (count, `Save current team` in the card header) with a gallery of tiles; card "Practice kit" of two rows.

## P5.2 Elements and mapping

| Element | Board | Code today | Place |
| --- | --- | --- | --- |
| Tile | name, "N roles" tag, roles line, `Use` and `Edit` | `TemplatesSection.tsx:100-170`: gallery by "Comes with OrgAI" (built in, read only) and "Saved from your projects"; tag "<kind> · N roles"; status "Used N times", "Read only" or saved date; detail with the team chips, `template-new-project` (opens New project with the template), `template-duplicate`, `template-remove` | Designed as a tile. Mapping: `Use` = `openNewProject` (`template-new-project`); `Edit` has no equivalent (no template editor; built-ins say "Duplicate it to change it"). Not designed: keep Duplicate and Remove as a ⋯ menu on the tile; do not draw Edit unless the owner asks for template editing (new functionality) |
| Save current team | button in the card header | "Save this team as a template" lives in a project's Team tab (`SaveTemplateDialog`, `components/templates/SaveTemplateDialog.tsx`); the App pane has no button, only the empty text "No templates yet. Save one from a project's Team tab, under Templates." | New in this pane. It needs a project: show it only when a project is open in the sidebar (`useMenuProject`), opening `SaveTemplateDialog` for that project; otherwise hidden. Renderer only. Owner to confirm |
| Built-in group, kind filter, search, empty state | not drawn | `kinds` filter chips when more than one kind, search over six templates, "None yet." | Not designed: keep, as in Skills (chips and search in the card's top row, groups as `.og-group`) |
| Detail panel | not drawn | description, "The team (N roles)" chips, notes | Not designed: keep, opened as a dialog from the tile |
| Practice kit rows | "Export your kit" / "Templates, skills and presets in one file." `Export`; "Import a kit" / "Imported text is shown before anything is added." `Import` | `KitSection.tsx`: title "Practice kit", description "Skills, custom servers, presets and templates in one file. Secret values and sign-ins never go in it.", `kit-export` (opens `KitExportDialog`), `kit-import` (file pick, `KitImportDialog` preview), import notice `kit-import-notice` with `kit-open-connectors` | Designed. Keep the dialogs and the notice; keep the "Secret values and sign-ins never go in it." sentence (the board drops it): put it as the card's hint. Kit text is untrusted: preview as plain text |

## P5.3 Tests

`e2e/connections.mjs` (template rows: `template-row`, `template-builtin`, `template-detail`, `template-duplicate`, `template-remove`, lines ~190-260), `e2e/skills.mjs` (kit export), `e2e/cli-skills-kit.mjs` (CLI, unaffected). `template-gallery`, `template-detail` change with the gallery; `template-row` and `template-builtin` stay on the tile.

## P5.4 Open items

Edit has no code; Save current team needs a project; the practice kit hint.

---

# Part 6: About and updates (`SetAbout`)

![About, dark](../screens/SetAbout.dark.jpg)

Reference `../reference/SetAbout.html`. Generator `../source/p-settings.mjs:119-131`. Replaces `components/updates/UpdatesSection.tsx` layout, `SupportRows` and the About and Help blocks in `AppSettingsView.tsx:770-850`.

## P6.1 Layout

No primary action. Cards: Updates, Help, About OrgAI.

## P6.2 Elements and mapping

| Group | Board | Code today | Place |
| --- | --- | --- | --- |
| Updates | one row: "OrgAI 0.1.9" / "Up to date. Checked 2 hours ago." with `Check now` | `UpdatesSection.tsx:170-262`: "Installed version" (`updates-current`), status line (`updates-status`, `updateStatusLine`), capability note (`updates-capability`, shown when the install cannot self-update), "last checked" line (`updates-checked`), download progress bar (`updates-progress`), one primary action whose label follows the state (`updates-action`: Check for updates, Checking…, Download update, Downloading…, Restart and install, Retry download, Check again, Open release page; `lib/updates.ts:90-110`), "Open release page" (`updates-release-page`), feedback line (`updates-feedback`), release notes as plain text (`updates-notes`), a confirm dialog before install (`updates-install-confirm`), the sidebar `UpdateNotice` | Designed as a row, but the row must carry every state above: the one button label follows the state (board's "Check now" is the idle label; code label "Check for updates" wins). Progress bar, notes and feedback appear under the row when they apply |
| Updates | switch "Download updates in the background" / "Installs when you quit." | `auto-update-check-switch`, label "Check for updates automatically", hint "Checks at launch, then every six hours. Nothing downloads until you choose." (`autoUpdateCheck`) | **Conflict.** The board's copy describes automatic download and install on quit; the code never downloads or installs on its own (`autoDownload = false`, `docs/agent-notes/updates.md`). Keep the code's setting, label and hint. If the owner wants background download, that is new main-process work and a new setting. Flag |
| Help | "Ask OrgAI about itself" / `Open Chat`; "Keyboard shortcuts" / `Show`; "Report a problem" / "Opens a draft with your version and system." `Report` | `ask-orgai-row` ("Ask how OrgAI works", button "Ask OrgAI about itself" `ask-orgai-button`, `askOrgAI()`), `shortcuts-row` (button "Show shortcuts" `about-shortcuts`, `openKeyboardShortcuts`), `report-problem-row` (button "Report" `about-report`, hint "Opens a prefilled issue (version, system) in your browser. Nothing is sent until you submit.") | Designed. Use code button labels ("Ask OrgAI about itself", "Show shortcuts", "Report"); keep the full report hint (it says nothing is sent until you submit) |
| Help | not drawn | "Details for support" (`about-support-copy`, "Copy"/"Copied", "Version, system and provider status. No project content.") | Not designed: keep as a row in Help |
| About OrgAI | "Licence" / "MIT" `View`; "Terminal command" / "Install the orgai command with npm." `Copy command` | "Licences" / "Electron and Chromium." `View` (`about-licences`, `about.openLicences`); the orgai command row is in General (`CliCommandRow`: install, cancel, remove old, command text, copy; status, hints and a no-npm reason) | Terminal command row moves here as the board shows, with all of `CliCommandRow` (install `cli-command-install`, cancel, "Remove the old orgai command", status `cli-command-status`, `cli-command-text` plus Copy command, notices). The board's single "Copy command" is not enough. Licence: code opens the Electron and Chromium licences file; the board shows "MIT". Keep the code row; add OrgAI's own licence only if the owner supplies it (unverified: no OrgAI licence viewer exists) |
| About OrgAI | not drawn | version with "Dev build" and "Mock adapter" badges (`isDevBuild`), "Made by" link (`about-maker`, Cybrid Software LLC), Platform (`<platform> · packaged|development`), Data folder and Logs folder with Copy and Open (`app.openPath`) | Not designed: keep as rows in About OrgAI. Maker text is a fixed constant, not user data |

## P6.3 Interactions

All Exists. The Help menu's "Check for Updates…" (`openUpdates()` in `lib/menuActions.ts`) lands on this pane and focuses the Updates heading (`appsettings-updates-title`, section id `appsettings-section-updates`): keep that id and a focusable heading on the Updates card. The sidebar `UpdateNotice` opens this pane. Release notes from the feed are untrusted: a text node only, never HTML or Markdown (`updates-notes`).

## P6.4 Tests

`e2e/updates.mjs` (every state; `updates-block`, `updates-action`, `updates-status`, `updates-current`, `updates-checked`, `updates-capability`, `updates-progress`, `updates-feedback`, `updates-notes`, `updates-release-page`, `updates-install-confirm`, `auto-update-check-switch`, `updates-announce`), `e2e/install-row.mjs` (the Terminal row moves from General Advanced to About: update its `adv` locator), `e2e/menu.mjs` (`about-block`, keyboard shortcuts), `e2e/connections.mjs:249-260` (`about-block`, `about-maker`).

## P6.5 Open items

The auto-download copy conflict (above); licence row; where the Terminal row goes (the board's About; the code's General).
