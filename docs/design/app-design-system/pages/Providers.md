# AI providers and the provider pop-ups (`SetProviders`, `SetProvidersClaude`, `SetProvidersOpenAI`, `SetProvidersProxy`)

> The AI providers pane (a tile for each provider, a Costs card) and the three provider pop-ups (Claude, OpenAI Codex, proxy) that hold every setting the old provider cards held. One pop-up layout, every field, every state.

| | |
| --- | --- |
| Screens | pane: `../screens/SetProviders.dark.jpg`, `../screens/SetProviders.light.jpg`. Claude: `../screens/SetProvidersClaude.dark.jpg`, `.light.jpg`, state key (API key sign-in) `../screens/SetProvidersClaude.key.dark.jpg`. OpenAI Codex: `../screens/SetProvidersOpenAI.dark.jpg`, `.light.jpg`, state device (ChatGPT sign-in by device code) `../screens/SetProvidersOpenAI.device.dark.jpg`. Proxy (a test running): `../screens/SetProvidersProxy.dark.jpg`, `.light.jpg`; states ok `../screens/SetProvidersProxy.ok.dark.jpg`, idle `../screens/SetProvidersProxy.idle.dark.jpg` |
| Reference markup | `../reference/SetProviders.html`, `SetProvidersClaude.html`, `SetProvidersClaude.key.html`, `SetProvidersOpenAI.html`, `SetProvidersOpenAI.device.html`, `SetProvidersProxy.html`, `SetProvidersProxy.ok.html`, `SetProvidersProxy.idle.html` |
| Generator | `../source/p-providers.mjs` (the pop-ups and the state machine pieces `providerExtra`), `../source/p-settings.mjs:60-78` (the pane), `../source/p-motion.mjs:52-53, 124` (the provider cue) |
| Replaces | `components/connections/ConnectionsPanel.tsx`, `ConnectionCard.tsx`, `ProxyCard.tsx` (the card bodies move into the pop-ups), `TierEditor.tsx` and `ModelList.tsx` (layout), the `TierTable` and `SettingsGallery` detail panel in `ConnectionsPanel.tsx:68-340`, the `SettingsAdvanced` "Advanced settings" disclosure of the pane (`AppSettingsView.tsx:743`), `AddProxyDialog.tsx` styling |
| Build stream | P14 AI providers (the frame comes from F8), in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![AI providers, dark](../screens/SetProviders.dark.jpg)

The frame (nav card, context row, search, "Saved") is in `Settings.md`. This file starts from the pane's own cards.

## 1. What it replaces

These pages replace the AI providers pane. Do not keep the old layout, classes or components beside the new ones.

Today (`views/AppSettingsView.tsx:741-768`): `ConnectionsPanel` renders a section "Your providers" ("One default for new projects and Chat. Projects and roles can use another.") with a "Refresh all" button, a `SettingsGallery` of provider tiles in two groups ("Built in", "Proxies (N)" with an "Add proxy" button), a detail panel to the right that holds the selected provider's `ConnectionCard` (Anthropic, OpenAI) or `ProxyCard`, then a `TierTable` "Model tiers on <name>" below. At the end of the pane a closed "Advanced settings" disclosure holds Costs ("Community price list") and `ModelPricesSection`.

Deleted: the gallery detail panel, the in-card expand and collapse (`embedded`, `open`, `onToggle`, the chevron buttons), the `TierTable` read-only tier cards (their content becomes the pop-up's "Model for each tier"), the "Built in" / "Proxies" group split, the "Advanced settings" disclosure on this pane, `ConnectionCard`'s header row, and the per-card default row.

Kept as it is (same calls, same state, same test ids unless a section below says otherwise): `window.orgai.connections.update | connect | test | login | cancelLogin | logout | setSecret | createProxy | removeProxy | setDefault`, `models:list` / `refresh` through `loadModels`, the store slices `connections`, `models`, `modelsError`, `usageByConnection`, `login`, `defaultConnection`, `defaultConnectionChosen`, `defaultConnectionStored`, `defaultConnectionChanges`, `RemapNotices`, `RemapPreviewDialog`, `useConfirm`, the polite live region and `announce` context (`ConnectionsAnnounceContext`), `lib/proxyChecks.ts`, `lib/proxyForm.ts` (validation, defaults, `otherModelsHost`), `lib/tierMapping.ts` (`effectiveTiers`), `lib/modelFamily.ts`, `PROXIES_MAX = 20` (`src/shared/types.ts:71`).

## 2. Layout

### Pane

Context row: sentence "Where your agents' models come from.", search, primary "Add a provider". Cards (`.og-stack`, gap 16):

1. "Your providers": `.og-card` with `.og-card-h` (title, `Add a proxy` button) and an `.og-auto` grid (`--min: 220px`) of `.og-tile`: first line mark (`.og-avatar` with two letters) + name (`.og-strong`) + status at the right; one `.og-hint` line; button row: `Connect` (only when not connected, secondary) and `Settings`.
2. "Costs": two setting rows (below).

### Pop-up

One `.og-overlay.is-open` with `.og-card.og-modal.is-wide.og-pp[role=dialog][aria-label="<Name> settings"]` (css section 36, `orgai.css:1112-1138`). Parts:

| Part | Class | Spec |
| --- | --- | --- |
| Header | `.og-card-h.og-pp-h` | mark (`.og-avatar.is-lg`), name and one subtitle in `.og-row-main`, status (`.og-status`), close `×` button (`aria-label="Close"`) |
| Body | `.og-pp-b` | two columns 5fr / 6fr, scrolls on its own (`overflow-y: auto`); header and footer stay |
| Left column | `.og-pp-col` | how it connects (groups `.og-rgroup`, title `.og-sect-h`) |
| Right column | `.og-pp-col` | which models it gives: Model for each tier, Models |
| Footer | `.og-dialog-foot` | left: hint or destructive button; right: buttons |

Below 860 px the columns stack (left on top, a top border on the right column). The overlay is `position: absolute; inset: 0` over the page, max width `min(920px, 100%)`, `max-height: 100%`.

## 3. Elements

### 3.1 Pane: provider tile and Costs

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Tile | `.og-tile` | mark, name, status, one line, buttons | not connected, connecting, connected, error | hover lifts 2 px (`motion-lift`). When connected the tile gets one accent ring for a moment (`motion-ring`) |
| Tile status | `.og-status` + `is-done` / `is-idle` / `is-working` | Code vocabulary (`ConnectionsPanel.tsx:44-58`): Connected, Signing in, Needs attention, Not connected, Turned off (proxy `enabled === false`). The board shows "Connected", "Not connected" and "Connecting" for a proxy test | | Keep the code's words |
| Tile line | `.og-hint` | Board sample: "Max plan · 61% of the weekly limit", "API key · $12.40 today", "Bedrock, Vertex and others". Code today builds one line from: default marker, "Used by N projects" or "Not used by a project", "N models", "Plan N% used, resets in …" (`ConnectionsPanel.tsx:172-186`) and a tag "Signed in with Claude Code", "With an API key", "Signed in with your ChatGPT plan", "A proxy you run · LiteLLM reporting" (`howOf`) | | Build the line from the code facts, keep it to one line with ellipsis. The board's "$12.40 today" (spend today per provider) has no source in the store today: unverified, show it only if the Usage data gives a per-connection figure; otherwise omit |
| Connect button | `.og-btn.is-sm` | only when not connected | loading while connecting | Claude and OpenAI Codex: opens that provider's pop-up with focus in its first sign-in control (as the old header Connect did, `ConnectionCard.tsx:93-132`). Proxy: runs Test and connect (`testAndConnect`, disabled when the base URL is empty); board label "Connect" (code label on the proxy header was also "Connect", `aria-label="Test and connect <name>"`) |
| Settings button | `.og-btn.is-sm` | | | Opens the provider's pop-up. Motion `dialog` |
| Add a proxy | `.og-btn.is-sm` in the card header | | `inert` at `PROXIES_MAX` (20), with the reason `proxy-add-reason` "20 proxies is the most OrgAI keeps. Remove one to add another." | Opens `AddProxyDialog` (see 3.5). Code label "Add proxy" (`proxy-add`): board says "Add a proxy"; the board label is used because SPEC.md 13.2 and the board agree; flag the rename |
| Add a provider (primary) | `.og-btn.is-primary` in `.og-ctx` | | | New. Built-in providers cannot be added; the only thing that can be added is a proxy. Build: same action as "Add a proxy" (opens `AddProxyDialog`). Two buttons for one action breaks "say it once" (SPEC.md rule 5): owner to decide whether to drop one. Flag |
| Costs: Model prices | `.og-setting` | "Model prices" / "Used for every estimate in Usage." `Edit prices` | | Opens the existing `ModelPricesSection` (table of overrides, add, edit, clear override, USD per million tokens, `model-prices`, `model-price-add`, `model-price-save`, `model-price-edit`, `model-price-clear`) in an `.og-dialog`. Deep link `model-price` must open this dialog (`e2e/connections.mjs:224-228`). Text of the row: code today is title "Model prices", description "USD per million tokens, for models whose provider reports no cost. Overrides win over proxy prices, then built-in." |
| Costs: Ask before using a more capable model | `.og-setting` switch | | | **Conflict.** This is a per-project setting today (`askBeforeStrongerModel`, `src/shared/types.ts:845`, project Models pane `PsModels`), not an app setting. The Costs card in the code holds "Community price list" (`communityPrices`, `community-prices-switch`), which the board does not draw. Do not add an app-level switch without the owner's yes (it needs a new `AppSettings` field, main-process work and the Reviewer, because it can raise spend, CLAUDE.md). Build the Costs card with "Community price list" (code label, hint "Fetches public prices for models with none built in. Your prices win.") and put the board's row on the open-questions list |
| Banners and notes | existing | "No connection yet. Connect one to run projects." (when none is connected), "Could not load connections" with Retry, `RemapNotices`, the polite `connections-live` region | | Not designed: keep, as `.og-hint` lines or the kit's banner above the tiles |
| Refresh all | | button "Refresh all" (title "Reload status and model lists"; reloads connections then `loadModels(id, true)` for each connected one) | | Not designed: keep. Place as a ghost button in the "Your providers" card header (one control per header: the card header has "Add a proxy"; put Refresh all in the card's footer row or as the pane's context-row secondary). Owner to confirm |

### 3.2 Claude pop-up (`SetProvidersClaude`, state key)

Header: mark "CL" (hue `h8`), name "Claude", subtitle "Anthropic", status. Code names the provider "Anthropic" (`META.anthropic.name`, `BUILTIN_NAME`, tile name) and OpenAI "OpenAI"; the board and SPEC.md 13.2 say "Claude" and "OpenAI Codex". SPEC.md lists no rename list: flag as an owner decision. Build the board's names in the pop-up header and tile; keep "Anthropic" as the subtitle.

| Group | Element | Shows | Calls | Notes |
| --- | --- | --- | --- | --- |
| Sign-in | `.og-seg` "Claude Code login" / "API key" | `auth.kind` `subscription` / `apiKey` | `switchAuth` -> `connections.update` then `connections.test` (`saveAndProbe`, `ConnectionCard.tsx:98-111, 337-352`) | Switching to API key while connected asks first: confirm "Switch to API key?" body "OrgAI signs out of the Claude login." button "Switch to API key" (`ConnectionCard.tsx:342-345`). Keep. Code label for the second option is "API key from environment variable"; board says "API key" and the field below names the variable: use the board's short label with the field label "Environment variable" |
| Sign-in (login) | tile "Signed in · Max plan" / "Uses the Claude Code sign-in on this computer." + `Sign out of OrgAI` | connected + login | `disconnect`: `connections.update({ ...conn, enabled: false })`, notice "Signed out. Your Claude Code login is unchanged." | Hint under it: "Signing out here does not change your Claude Code login." (code: `More` "Your Claude Code login is not changed.") |
| Sign-in (login, not connected) | `Connect` primary | `connect()` -> `connections.connect(id)` then `loadModels(id, true)` | Not designed (board draws only the connected state): keep, in place of the "Signed in" tile |
| Sign-in (key) | "Environment variable" mono input, `ANTHROPIC_API_KEY` | `auth.envVar` | on change: strip to `[A-Za-z0-9_]` and `connections.update` (`onSave`); on blur: `saveAndProbe` | Hint "OrgAI never stores the key. It reads it from this variable when a run starts." Keep. The key itself is never shown or typed here |
| Sign-in (key) | `Connect` + hint "Signs OrgAI out of the Claude login. You are asked first." | `connect()` | When connected the button is `Sign out of OrgAI` (`disconnect`), with the note "Your Claude Code login is not changed." |
| Plan limits | two `.og-rank` meters: "5-hour window", "This week" + link "Usage" | `usageByConnection['anthropic'].windows.fiveHour.utilization` and `.sevenDay.utilization` (`UsageStatus`, `src/shared/types.ts:4130-4155`; the same data `planLimit` reads, `ConnectionsPanel.tsx:78-90`) | link navigates to the Usage page | New element; renderer only (data already in the store). Shown only for a plan sign-in (`authMode === 'subscription'` and `available`); hide the group with an API key and show a muted "Plan limits are reported for Claude Code sign-ins." when the data is missing. Unknown is never drawn as 0%. The two figures repeat the Usage page's Plan limits (SPEC 13.2: "repeats two figures from Usage") |
| New projects | chip "Default for new projects and assistants" + `Back to automatic` | `isDefault`, `defaultMode(id, chosen, stored)` ("Chosen" / "Automatic" word shown beside the badge today, `default-connection-mode`) | `setDefaultConnection(null)` | Back to automatic only when mode is `chosen` (`connection-default-auto`). Keep the mode word. Not default: hint "New projects and assistants use <current default>." + `Use <Name> instead` (`connection-make-default`, `setDefaultConnection(id)`). Code label "Use for new projects"; SPEC 13.2 names "Use OpenAI Codex instead" so the board label applies. A refusal (`<Name> is not connected. …`) shows as an error line (`connection-default-error`) and is announced |
| Model for each tier | four rows, label + hint + selector | `info.connection.tierModels`, `autoTiers`, `effectiveTiers(...)` | `TierEditor` staged edit, see 4.3 | |
| Models | count, "Updated 2 hours ago", `Refresh`, search, list | `models[id]`, `info.modelsRefreshedAt`, `info.modelsError` | `Refresh` = `connections.test(id)` then `loadModels(id, true)` (`refresh`, `ConnectionCard.tsx:113-126`) | See 4.4 |
| Footer | hint "Changes apply to runs that start after this." + `Done` | | closes | Not designed: connection error banner "Connection error" with "Copy details" (`CopyDetails`) and the success notice. Keep them at the top of the left column as an inline banner |

### 3.3 OpenAI Codex pop-up (`SetProvidersOpenAI`, state device)

Header: mark "OA" (`h5`), name "OpenAI Codex", subtitle "OpenAI", status ("Connected", "Signing in", "Not signed in" in the board; code words as in 3.1).

| Group | Element | Shows | Calls | Notes |
| --- | --- | --- | --- | --- |
| Sign-in | `.og-seg` "ChatGPT sign-in" / "API key" | `auth.kind` `chatgpt` / `apiKey` | `connections.update` + `test` (`onSaveProbe`, `ConnectionCard.tsx:425-428`) | No confirm exists for this switch today; none added. Code labels "Sign in with ChatGPT" and "API key from environment variable"; board "ChatGPT sign-in" and "API key": board labels used (flag) |
| API key | "Environment variable" input `OPENAI_API_KEY`, hint as Claude, tile "Connected with a key" / "$12.40 spent today" + `Sign out of OrgAI` | | same as Claude key mode; sign out = `connections.logout('openai')` | The "$12.40 spent today" line: unverified source (see 3.1). Note "The environment variable is not changed." Not connected: `Connect` instead of Sign out |
| ChatGPT sign-in | hint "Uses your ChatGPT plan. No API key needed." | | | Exists |
| ChatGPT sign-in | "Sign in with" `.og-seg.is-sm` Browser / Device code | `method` `browser` / `deviceCode` | local state; locked while a sign-in is running (`if (!signing) setMethod`) | Exists |
| Browser | `Sign in with ChatGPT` primary + hint "Opens your browser. Finish signing in there." | | `connections.login('openai', 'browser')` -> `LoginStart` | Code shows "Finish signing in in your browser." while signing; and a `Cancel` button (`connections.cancelLogin(loginId)`) while `signing`. Keep Cancel (board omits it in the browser state) |
| Device code | before start: `Get a code` primary | | `connections.login('openai', 'deviceCode')` | Board draws only the started state. Keep `Get a code` |
| Device code started | tile `.og-pp-code`: "Go to" + `auth.openai.com/codex/device` (mono, from `start.verificationUrl`) + `Copy` + `Open`; "Enter" + the code (`.og-usercode`, `start.userCode`, `aria-label` spells the characters) + `Copy code`; status "Waiting for the code" + `Cancel` | `login` store slice (`state`: success, error, cancelled) | Copy = `CopyButton`; Open = `window.open(url, '_blank', 'noopener')`; Cancel = `cancelLogin` | Code text is "Waiting for approval…"; board text "Waiting for the code". Code wins: "Waiting for approval…" (flag) |
| Signed in with ChatGPT | not drawn | | button `Sign out of ChatGPT` (`connections.logout('openai')`), note "Removes the ChatGPT login OrgAI keeps for Codex." | Not designed: keep, shown in place of the sign-in tile when connected |
| Sign-in error | not drawn | `error` text, dismissible banner ("Sign-in was cancelled", "Sign-in failed" or main's detail) | | Not designed: keep as an inline banner |
| New projects | hint "New projects and assistants use Claude." + `Use OpenAI Codex instead` | | `setDefaultConnection('openai')` | As Claude. The sample hint names Claude because Claude is the sample default: build the name from the current default |
| Plan limits | not drawn | Codex ChatGPT plan windows are also in `usageByConnection['openai']` | | Not designed: the code shows "Plan N% used" on the tile for either provider; keep that on the tile line. No group in the Codex pop-up |
| Model for each tier / Models / Footer | as Claude (models `codex-large` etc. are sample) | | | |

### 3.4 Proxy pop-up (`SetProvidersProxy`, `.ok`, `.idle`)

Header: mark "LP" (`h3`), name (the proxy's name), subtitle "A gateway you run", status (Testing / Connected / Not connected).

Left column:

| Group | Element | Shows | Calls | Notes |
| --- | --- | --- | --- | --- |
| Address | "Name" input | `conn.name` | `save()` -> `connections.update` | Validated by `validateProxyForm` (`lib/proxyForm.ts`: required, duplicate against other connection names, `nameProblem`). Errors appear under the field (`field-error`, `pc-<id>-<key>-error`) after the first Save or Test attempt |
| Address | "Proxy base URL" mono input | `anthropicBaseUrl` | same | Hint "Claude requests go here." (code: "Claude requests. OpenAI uses the address below."; code wins: flag) |
| Address | "OpenAI base URL (optional)" | `openaiBaseUrl` | same | Placeholder and hint follow `defaultOpenAIUrl`: "Left empty: <url>" or "Left empty, it is the proxy base URL plus /v1." |
| Address | "Models endpoint (optional)" | `modelsUrl` | same | Placeholder/hint from `defaultModelsUrl`: "Left empty, it is the OpenAI URL plus /models." Warning when the models host differs: "The key will be sent to <host>, a different host from the proxy URL. Only use a host you trust." (`proxy-models-host-note`). Keep |
| Address | `Save changes` | shown only when the form is dirty | `save()`; notice "Changed. Test and connect to apply." (urls changed) or "Saved." | Not designed (board has no Save button; fields apply on Test and connect). Keep: place beside the Test button's hint or fold into Test and connect, which already saves first (`testAndConnect`, `ProxyCard.tsx:213`). Recommended: keep `Save changes` as a secondary button in the footer, shown only when dirty (`proxy-save`) |
| Key | tile "API key saved" / "Encrypted on this computer. Never shown again." + `Replace` + `Delete key` | `conn.hasApiKey` | Replace = `connections.setSecret({ id, apiKey })`, notice "Key saved. Test and connect to apply.", focus moves to Test; Delete key = confirm "Delete the key for <name>?" body "The stored key is deleted and <name> is disconnected. The addresses are kept." plus the used-by sentence, button "Delete key" (danger, `proxy-delete-key-confirm`) then `connections.logout(id)`, notice "Key deleted. The addresses are kept." | Keep the confirmation. The old `SecretField` also offered `Clear` (`setSecret({ apiKey: null })` with its own confirm "Clear API key for <name>?", notice "Key cleared."): the board has one delete button. Keep `Delete key` (logout) only; drop the second route (owner to confirm: it kept the connection record enabled, logout does not). The key is never echoed back; Replace opens an empty password field (Enter saves, Esc cancels) |
| Key (no key saved) | not drawn | | `SecretField` in `notSet` state: empty password input with Save | Not designed: keep, as the tile replaced by an empty password input and `Save key` |
| Key | switch "Use LiteLLM reporting" + hint "Reads prices and spend from the proxy. The key needs access to its reports." | `litellmFeatures` | part of the same `save()` | Per proxy (SPEC 13.2). Code text: label "Use LiteLLM reporting", description "The key is sent to the reporting endpoints and needs access to reports." Code wins: flag. Changing it marks the form dirty |
| Last test | while testing: three rows "Reaching the proxy", "Checking the key", "Listing models" (`.og-psteps.is-col`; each `is-now` pulses then `is-done`) | status `connecting` | `connections.connect(id)` | The real call returns once; the three-step animation is a time-based cue (`providerExtra` in the generator uses a counter): build it as a timed progression, never as progress data (no per-step events exist). Unverified that main reports steps |
| Last test | after: four result rows | `info.status.checks` through `checkLines`: "Reached <host>" / "Could not reach <host>", "Key accepted" / "The key was refused", "N models listed" (1: "1 model listed"), plus `reportsNote` ("This proxy reports prices and spend." and its variants) | | Board shows "14 models found" and "Reports prices and spend" / "Prices and spend are not read": code text is "N models listed" and the `reportsNote` sentences; code wins, flag. Keep `data-testid=proxy-checks`, `proxy-check` with `data-check` and `data-ok`, `proxy-reports-note` |
| Last test | idle: hint "Not tested yet. Test and connect to use this proxy." | no checks | | Failure: `Connection error` banner with the detail and `Copy details`; a key refused or an unreachable host shows as a failed check row with the error detail. Not designed: also keep the warning "The saved key was removed…" (`KEY_REMOVED_RE`, `proxy-key-removed`) and the inline error banner (`proxy-error`) |
| Last test | "Just now" / "Never" at the right | `info.status.checkedAt` | | Use `relativeTime(checkedAt)` |

Right column:

| Group | Element | Notes |
| --- | --- | --- |
| Empty | tile "No models yet" / "Models and their tiers appear here when the test passes." | shown until the proxy is connected |
| Model for each tier, Models | as 4.3, 4.4, with the family filter `.og-seg.is-sm` "All N / Claude N / OpenAI N / Other N" (`SegmentedControl` "Filter models by family") | models appear with `motion-enter` when the test passes |
| Used by | `.og-chip` per project + hint "Move it to another provider before you remove this proxy." | `info.usedBy` (id, name; at most 50): `usedByText` shows five names and "(and N more)". Not designed: the board draws one chip; show up to five chips and the "and N more" text |

Footer: left `Remove proxy` (ghost, danger, `disabled` while a project uses it), right `Close` and primary `Test and connect` (label `Testing…` while running, `Test again` after a pass; code label stays "Test and connect" when not connected).

`Remove proxy`: confirm "Remove <name>?" body "The stored key is deleted. Past runs keep showing the name as "Removed proxy"." button "Remove proxy" (`proxy-remove-confirm`), then `connections.removeProxy(id)`; main refuses when a project started using it meanwhile and the error text names the projects (`proxy-error`). While used: the button is `inert`/disabled and `proxy-remove-reason` is the sentence "<name> is used by: <names>. Move those projects to another connection first (Project settings > General > Connection)." The board's footer hint is the Used by line; keep the code's full sentence there too (the "Project settings > General" path is out of date: the project pane is now "Models", see `PsModels`; update to "Project settings > Models"; flag).

Not designed: "New projects" group for a proxy (default badge, `Back to automatic`, `Use for new projects`), shown today for a connected or default proxy (`ProxyCard.tsx:395-415`). Keep: add the same New projects group at the end of the proxy's left column. Also the card's default badge in the header.

### 3.5 Add proxy dialog (not on the board)

`AddProxyDialog.tsx` ("Add proxy", "Route models through a gateway you run.", `proxy-dialog`): the four address fields (autofocus Name), the "Use LiteLLM reporting" checkbox, "API key (optional)" password input (`proxy-key`, "Encrypted on this computer. Never shown again."), Cancel and "Add proxy" (`proxy-submit`) -> `connections.createProxy`, then `connections.connect(id)`; failure banner "Could not add the proxy" (`proxy-add-error`). Not designed: keep, restyled as `.og-dialog`. After success the new proxy's pop-up opens, or the tile is focused and announced ("<name> added. Connected." or the detail), as today (`onAdded` in `ConnectionsPanel.tsx:128-135`).

## 4. Interactions

### 4.1 Pane

| Action | Behaviour | Status |
| --- | --- | --- |
| Open the pane | `load()` connections, default connection, models for each enabled connection | Exists |
| Settings | opens the pop-up for that provider; focus to the first control; Escape or × or Done closes and returns focus to the Settings button | Changed (was select tile and show detail) |
| Connect (built-in) | opens the pop-up focused on the sign-in control | Changed |
| Connect (proxy) | `testAndConnect` | Exists |
| Add a proxy / Add a provider | `AddProxyDialog` | Exists / New placement |
| Refresh all | `load()` then `loadModels(id, true)` on every connected provider | Exists |
| Edit prices | `ModelPricesSection` in a dialog | Changed |
| Community price list switch | `patch({ communityPrices }, true)` | Exists |
| Status changes | announced once through the pane's live region: "<name>: connected / connecting / connection error / not connected" | Exists |

### 4.2 Pop-ups, common

| Action | Behaviour |
| --- | --- |
| Open | rises 8 px and scales from 96% as the backdrop fades in (`dialog` recipe); focus into the dialog |
| Close | `×`, `Done` or `Close`, Escape, backdrop click; leaves by a 100 ms fade; focus returns to the opener |
| Close while a sign-in or test is running | Not designed. Today the card stays mounted and the sign-in continues in the `login` store, but the device code shown is local state (`start`) and is lost when the card unmounts. Build: keep the sign-in state in the store or ask "Stop signing in?" before closing. Owner to decide; recommended: keep the code visible when the pop-up is reopened |
| Changes apply | "Changes apply to runs that start after this." Unchanged behaviour: runs already going keep their model |

### 4.3 Model for each tier (all three)

Four rows (code `MODEL_TIER_OPTIONS`, `src/shared/types.ts:84-89`): hint text from `TierEditor.tsx` ("Most capable. Orchestrators and hard problems.", "Senior roles.", "Most roles.", "Cheapest. Lookups and simple edits."). Board labels: "Most capable", "Advanced", "Standard", "Fast" with hints "Orchestrators and hard problems", "Senior roles", "Most roles", "Lookups and simple edits".

**Tier names, owner decision.** The board calls the tiers Most capable / Advanced / Standard / Fast. The code has three different sets: the stored tier ids `top` / `deep` / `everyday` / `fast`; `MODEL_TIER_OPTIONS` labels "Top", "Deep", "Everyday", "Fast" (`types.ts:84`, used by `TierEditor`, `ModelSelect` option labels and the Team role panel); and `TIER_PLAIN` "Most capable", "Deep thinking", "Standard", "Fast" (`ConnectionsPanel.tsx:30-35`, used by the `TierTable` and the new-run and role pickers per ui-overhaul owner decision 8). The board's "Advanced" matches none of them. Flag: confirm the plain names with the owner before the build changes labels. The ids never change (`ModelTier`). Until confirmed use `TIER_PLAIN` names (the plain names already shipped) and the board's hints.

| Element | Behaviour |
| --- | --- |
| Selector (`.og-sel`) | button showing optional "Auto" and the model id in mono; opens a menu of the connection's models grouped by family (`ModelSelect`, `groupByFamily`, each option names its family when families are mixed, "(recommended)" suffix). `data-testid=tier-select`, `data-tier` |
| "Auto" | shown when `autoTiers` includes the tier or `effectiveTiers(...).automatic` (`tier-auto`). Picking a model makes it manual (hint on the badge today: "Chosen automatically; moves to a newer model when one is discovered. Choosing a model makes it manual."). Pane hint: "Auto moves to a newer model when one appears. Pick a model to keep it fixed." |
| Staging | Today edits are staged: a draft, `Apply mapping` and `Discard` buttons, `Reset` (`defaultTierModels(models)`), and a confirmation `RemapPreviewDialog` when the change would remap roles in projects (`hasImpact`, `previewRemap`). The board shows selectors with no Apply button. Keep every confirmation: a pick stages the change; when no project role is affected it applies at once (`apply()` -> `connections.update`); when roles are affected the preview dialog opens first and Apply is its confirm. A staged pick that is not yet applied shows the footer note and Discard. Keep `Reset` as a ghost link in the group header (the board has none: Not designed, keep) |
| Row states | invalid (model no longer in the catalog): option "<id> (unavailable)" disabled and the message "<id> is no longer available. Pick another."; duplicate of an earlier tier: "Same model as <tier>"; a banner "Some tiers point at models that are no longer in the catalog." |
| Announcement | "Mapping applied on <name>. <Tier>: <model or automatic>, …" |
| Shown | only when the provider is connected (code: `connected &&`). Not connected: the right column shows the empty tile |

Roles per tier (`TierTable` "Roles N") is read-only information in the old `TierTable`; not on the board. Not designed: keep, as a count in each row's hint ("Used by N roles") if the data (`usage.get(id).tiers`) is kept.

### 4.4 Models list

| Element | Behaviour |
| --- | --- |
| Count and time | "Models N", "Updated 2 hours ago" (`info.modelsRefreshedAt`, `relativeTime`). When `info.modelsError`: "Last refresh failed: <message>" in warning colour (`models-refreshed`) |
| Refresh | ghost `Refresh`: `connections.test(id)` then `loadModels(id, true)`; busy state; error shown as a banner. Replaces the header refresh `IconButton` (`connection-refresh`) |
| Search | `.og-search` "Search models", Escape clears; matches id and label |
| Family filter | proxy only (board), segmented "All N / Claude N / OpenAI N / Other N". Code shows this filter for every connection and the family counts in the title when families mix (`mixedFamilies`); keep it wherever families are mixed |
| Rows | `.og-row` mono id, "Recommended" tag, family at the right. Code also shows the label when different from the id, a "context <N>" badge (`formatContext`) and the tier name that model fills (`tierOf`, "Top" etc.). Not designed: keep the context and tier badges. Grouping by family with group titles `Claude 6` stays |
| Overflow | board shows "and N more"; code shows a scrolling list (`model-scroll`, `tabIndex=0`). Keep the scroll list |
| States | loading skeleton; "Could not load models" banner with Retry; "This connection returned no models" with Refresh; "No models match "<query>"" with Clear search; route hint (`model-route-hint`) for proxies |

### 4.5 Connect, test and sign-out flows (calls)

| Flow | Call and order |
| --- | --- |
| Claude Connect | `connections.connect('anthropic')` -> store `setConnectionInfo` -> `loadModels(id, true)` |
| Claude switch to key | confirm -> `connections.update(auth apiKey)` -> `connections.test(id)` -> `loadModels(id, true)` if connected |
| Claude sign out | `connections.update({ ..., enabled: false })` |
| OpenAI ChatGPT | `connections.login('openai', method)` -> `login` events (`success` triggers `loadConnections()` then `loadModels('openai', true)`; `error` / `cancelled` show text) -> `cancelLogin(loginId)` |
| OpenAI sign out | `connections.logout('openai')` |
| Proxy Test and connect | save first when dirty (`save()`; stops on validation errors and focuses the first bad field) -> `connections.connect(id)` -> checks lines announced -> `loadModels(id, true)` when connected |
| Proxy key | `connections.setSecret({ id, apiKey })` (Replace) / `connections.logout(id)` (Delete key, confirmed) |
| Proxy remove | confirm -> `connections.removeProxy(id)` -> `loadConnections()` -> announce "<name> removed" and focus the Proxies heading / the tile grid |
| Default | `useAppStore.setDefaultConnection(id | null)` -> `connections.setDefault`; refusal shown inline |

Secrets: a typed key is never kept after saving, never echoed, never in a log or error (`appSecretReason`, `errText`, `cleanIpcError` clean main's text). Env var names are sanitised to `[A-Za-z0-9_]`. Unchanged.

## 5. New functionality

| Item | Needs | Rule |
| --- | --- | --- |
| Provider pop-ups replacing the in-card bodies | renderer only | same calls |
| Plan limits in the Claude pop-up (two meters, link to Usage) | renderer only; data is `usageByConnection` | unknown is never zero |
| "Use LiteLLM reporting" inside the proxy pop-up | renderer only (the field `litellmFeatures` already saves with the proxy) | The Costs card's old "reporting" control was never an app setting in the current code; nothing to remove there |
| Auto marker in tier selectors | renderer only (`autoTiers` exists) | |
| Last test as three then four rows | renderer only (`status.checks` exists); the three live steps are an animation | |
| Tile line "$ today" | would need a per-connection spend figure; unverified | unknown cost is never shown as zero |
| App-level "Ask before using a more capable model" | shared types + main + Reviewer | a change that can raise spend needs the Reviewer; it only narrows from a non-desktop surface (`host/projectSaveGuard.ts`) |
| Renamed providers (Claude, OpenAI Codex), tier names (Advanced) | renderer labels; ids unchanged | owner decision |

## 6. Copy

Exact strings from the generator (`../source/p-providers.mjs`). Where the code text differs, the code wins unless noted.

| Place | Board text | Code today |
| --- | --- | --- |
| Pane card | Your providers | Your providers |
| Pane card button | Add a proxy | Add proxy |
| Primary | Add a provider | none |
| Tile buttons | Connect, Settings | Connect |
| Costs card | Costs; Model prices / Used for every estimate in Usage. / Edit prices; Ask before using a more capable model | Costs; Community price list; Model prices (section) |
| Claude header | Claude / Anthropic | Anthropic |
| Sign-in | Sign-in; Claude Code login; API key; Signed in · Max plan; Uses the Claude Code sign-in on this computer.; Sign out of OrgAI; Signing out here does not change your Claude Code login. | Authentication; Claude Code login; API key from environment variable; Sign out of OrgAI; Your Claude Code login is not changed. |
| Env var | Environment variable; OrgAI never stores the key. It reads it from this variable when a run starts.; Connect; Signs OrgAI out of the Claude login. You are asked first. | same field text; Connect |
| Switch confirm | (not drawn) | Switch to API key? / OrgAI signs out of the Claude login. / Switch to API key |
| Plan limits | Plan limits; 5-hour window; This week; Usage | none |
| New projects | New projects; Default for new projects and assistants; Back to automatic; New projects and assistants use Claude.; Use <Name> instead | Default for new projects and assistants; Back to automatic; Use for new projects |
| OpenAI | ChatGPT sign-in; Uses your ChatGPT plan. No API key needed.; Sign in with; Browser; Device code; Sign in with ChatGPT; Opens your browser. Finish signing in there.; Go to; Enter; Copy; Open; Copy code; Waiting for the code; Cancel; Connected with a key; $12.40 spent today; Signing out does not change the environment variable. | Sign in with ChatGPT; Get a code; Waiting for approval…; Finish signing in in your browser.; The environment variable is not changed. |
| Tiers | Model for each tier; Most capable / Orchestrators and hard problems; Advanced / Senior roles; Standard / Most roles; Fast / Lookups and simple edits; Auto; Auto moves to a newer model when one appears. Pick a model to keep it fixed. | Top / Deep / Everyday / Fast; "Most capable. Orchestrators and hard problems."; Automatic badge |
| Models | Models; Updated <when>; Refresh; Search models; Recommended; All 14; Claude 6; OpenAI 5; Other 3; No models yet; Models and their tiers appear here when the test passes. | Models (N); Models updated <when>; Search models; Recommended appears in option labels |
| Proxy | Address; Name; Proxy base URL; Claude requests go here.; OpenAI base URL (optional); Left empty, it is the proxy base URL plus /v1.; Models endpoint (optional); Left empty, it is the OpenAI URL plus /models.; Key; API key saved; Encrypted on this computer. Never shown again.; Replace; Delete key; Use LiteLLM reporting; Reads prices and spend from the proxy. The key needs access to its reports.; Last test; Reaching the proxy; Checking the key; Listing models; Reached <host>; Key accepted; 14 models found; Reports prices and spend; Prices and spend are not read; Not tested yet. Test and connect to use this proxy.; Used by; Move it to another provider before you remove this proxy.; Remove proxy; Close; Test and connect; Testing…; Test again | Claude requests. OpenAI uses the address below.; The key is sent to the reporting endpoints and needs access to reports.; "N models listed"; `reportsNote` sentences; Test and connect |
| Footer | Changes apply to runs that start after this.; Done | none |
| Statuses | Connected; Not connected; Connecting; Testing; Signing in; Not signed in | Connected; Signing in; Needs attention; Not connected; Turned off; badge words Connecting, Error |

## 7. Motion

From SPEC.md 14.4 "Settings · AI providers" (`../SPEC.md` lines 704-715):

| What | How | Recipe |
| --- | --- | --- |
| Pane body | fades in with a 4 px rise | `motion-view` |
| Connect | the button presses; status turns to "Connecting" and its dot pulses | `press`, `motion-pulse` |
| Connected | status swaps at once, the tile gets one accent ring, "Saved" comes and goes | `instant`, `motion-ring` |
| Provider tiles | lift 2 px on hover | `motion-lift` |
| Switch | thumb slides with a small overshoot | `switch` |
| Provider pop-up | rises 8 px, scales from 96%, backdrop fades in; leaves by fading in 100 ms | `dialog` |
| Sign-in choice | the fields for the other way swap at once; nothing slides | `instant` |
| Proxy test | each check pulses while it runs, then turns to a tick; results fade in; models rise in | `motion-pulse`, `motion-fade`, `motion-enter` |

Reduced motion and no-motion: end states at once. The generator's proxy board loops a test (testing 6 ticks, then ok, then idle) until a click; that loop is board-only, do not build it.

## 8. Accessibility

- The pop-up is `role=dialog`, `aria-label="<Name> settings"`, focus-trapped, Escape closes, focus returns to the Settings button. Use the app's `Dialog`.
- Close button `aria-label="Close"`. The sign-in segmented control is a `role=group` named "Sign-in"; the OpenAI method control "Sign-in method" (code) or "Sign in with".
- Device code: the code element carries `aria-label="User code K Q 7 M …"` (characters spelled, `ConnectionCard.tsx:~519`); copy buttons are named ("Copy URL", "Copy code"); "Waiting for approval…" is a polite status.
- Tier selectors: `aria-label="<Tier> model"` (existing `ModelSelect label`), messages tied with `aria-describedby`.
- Test steps: the four result rows are a labelled list "What the last test found" (`proxy-checks`); each step's state is text, not colour (tick, "is-now" bold).
- Status is icon plus words, never colour alone (`ConnectionStatusBadge`).
- Secrets: the key field is a password input labelled "API key for <name>, secret"; the saved tile has no value.
- Announcements: one polite region per pane (`connections-live`): status changes, "<name> added", "<name> removed", default changes, mapping applied. A decision card never takes focus from a text field.

## 9. Tests

Existing scripts: `e2e/connections.mjs` (provider tiles, default badge, tier table, proxy fields, Test and connect, delete key, remove, Advanced disclosure, notifications, About), `e2e/multi-provider.mjs` (role and project connection, remap preview), `e2e/project-connection.mjs`, `e2e/secrets-notices.mjs`, `e2e/model-switch.mjs` (reads model catalogs, no pane). Unit: `components/connections/planLimit.test.ts`, `lib/proxyChecks`, `lib/proxyForm`, `lib/tierMapping`, `lib/modelFamily` tests.

Selectors to update (the gallery detail panel and expand are gone):

- `[data-testid=provider-tile]` stays on the tile (`data-provider`, `data-kind`, `data-name`, `data-default`); `.settings-gallery-pick` is removed: tests click `Settings` instead (`connections.mjs:63`).
- `[data-testid=providers-gallery-detail] [data-testid=connection-card]` becomes the dialog: keep `data-testid=connection-card` and `data-provider` on the pop-up's section.
- `provider-tiers` / `provider-tier` (`TierTable`) are removed; `tier-select`, `tier-auto` stay.
- `connection-refresh` (header icon) is replaced by the Models group's `Refresh`: give it `data-testid=connection-refresh`.
- Keep: `connection-status`, `default-connection-badge`, `default-connection-mode`, `connection-make-default`, `connection-default-auto`, `connection-default-error`, `models-refreshed`, `proxy-test`, `proxy-test-header` (tile Connect), `proxy-save`, `proxy-delete-key`, `proxy-delete-key-confirm`, `proxy-remove`, `proxy-remove-confirm`, `proxy-remove-reason`, `proxy-checks`, `proxy-check`, `proxy-reports-note`, `proxy-models-host-note`, `proxy-key-removed`, `proxy-error`, `proxy-notice`, `proxy-name`, `proxy-anthropic-url`, `proxy-openai-url`, `proxy-models-url`, `proxy-litellm-features` (now a switch, was a checkbox: update `.check()` calls), `proxy-add`, `proxy-add-reason`, `proxies-heading`, `proxy-dialog`, `proxy-submit`, `proxy-key`, `proxy-add-error`, `device-code`, `model-list-count`, `model-route-hint`, `connections-live`, `community-prices-switch`, `model-prices`.
- `settings-advanced[data-pane=app-connections]` is removed (Costs is no longer in a disclosure): `connections.mjs:95-97, 205-206`.
- Add a test for the pop-up: open, Escape, focus return, tier pick with and without a remap, "Plan limits" hidden under an API key.

## 10. Done when

- [ ] Pane matches `SetProviders` at 1440 px and 760 px, dark and light.
- [ ] Each pop-up matches its screenshot and states: Claude login and key; OpenAI key, ChatGPT browser and device code; proxy testing, ok and idle.
- [ ] Every field and button in 3.2-3.5 maps to the call in 4.5; every confirmation (switch to API key, delete key, remove proxy, remap preview, clear) still appears.
- [ ] Secrets are never echoed; no value of a key is in the DOM.
- [ ] Tiers, Models, default, Used by, Remove proxy (off while used) work as before.
- [ ] No `ConnectionCard`/`ProxyCard` chrome, gallery detail panel, `TierTable` or Advanced disclosure remains.
- [ ] `npm run typecheck`, unit tests and the e2e scripts above pass.

## 11. Not designed or not verified

Not designed (keep today's behaviour; placement in the sections above): Refresh all; Add proxy dialog; Claude and OpenAI not-connected Connect buttons; Sign out of ChatGPT; sign-in error banner; connection error banner with Copy details; `Save changes`; the empty-key state of a proxy; `Reset`, Discard and the remap preview for tiers; Roles per tier counts; models context and tier badges, route hint, empty and error states; "New projects" group in the proxy pop-up; model prices dialog; Community price list; the "Turned off" proxy state; closing a pop-up mid sign-in.

Owner decisions to confirm:

1. Tier names. Board: Most capable / Advanced / Standard / Fast. Code: Top / Deep / Everyday / Fast (`MODEL_TIER_OPTIONS`) and Most capable / Deep thinking / Standard / Fast (`TIER_PLAIN`).
2. Provider names Claude and OpenAI Codex against the code's Anthropic and OpenAI.
3. "Add a provider" and "Add a proxy" do the same thing.
4. "Ask before using a more capable model" in Costs is project-level today.
5. Delete key against the old Clear key route.
6. "$ today" on the OpenAI tile.
7. Hint and label differences listed in section 6 (the code wins by default).

Not verified: live provider behaviour (CLAUDE.md: live providers unverified); that main reports no per-step events for a proxy test (the three-step view is an animation); the shape of `usageByConnection['anthropic'].windows` under an API key (assumed absent, `planLimit` returns null for non-subscription); whether `Dialog` (`components/ui/Dialog.tsx`) supports the wide two-column pop-up size without changes (not read).
