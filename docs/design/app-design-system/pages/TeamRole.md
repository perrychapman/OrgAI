# Team role panel (`TeamRole`, and the Role panel of `Team`)

> The panel that edits one role: who it is, how strong a model it uses, what it may touch, and who it works with. Four tabs, one control type per kind of choice.

| | |
| --- | --- |
| Screens | `../screens/TeamRole.dark.jpg`, `../screens/TeamRole.light.jpg` (the four tabs side by side); in the page: `../screens/Team.dark.jpg` (About), `../screens/Team.tab-model.dark.jpg`, `../screens/Team.tab-access.dark.jpg`, `../screens/Team.tab-team.dark.jpg` |
| Reference markup | `../reference/TeamRole.html`, `../reference/Team.html` and its three `Team.tab-*.html` states |
| Generator | `../source/p-role.mjs` (all four tabs and the live tab switch), `../source/p-team.mjs` (`TEAM_ROLE` sheet) |
| Replaces | `src/renderer/src/components/RoleInspector.tsx` (467 lines), `RoleModelPicker.tsx` (304), `components/team/RoleCapabilities.tsx`, `RoleStaffingControls.tsx`, `RoleDelegation.tsx`, `RoleToolGroups.tsx`, `RoleModelSentence.tsx` (layout only), the role-panel parts of `components/connectors/RoleServices.tsx` and `components/skills/RoleSkills.tsx` |
| Build stream | P10 Team, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![Team role panel, dark](../screens/TeamRole.dark.jpg)

## 1. What it replaces

This page replaces the existing role inspector. Do not keep the old layout, classes or components beside it.

Today (`RoleInspector.tsx:177-427`) the panel is one long scroll of ten sections: header with a red Remove button, What this role does, Model, How many at once, Where it can work (engagements), What it can use, Instructions, Who it can delegate to, Who it is, Team rules. The design splits the same controls into a header, four tabs (About, Model, Access, Teamwork) and a footer.

Kept (logic, not markup):

- All writes go through `useAppStore.updateRoles` (`RoleInspector.tsx:67-68`), the debounced project save, and the existing helpers in `lib/roleOps.ts`, `lib/roleStaffing.ts`, `lib/roleModels.ts`, `lib/roleConnection.ts`, `lib/roleCapabilities.ts`, `lib/toolGroups.ts`, `lib/delegation.ts`.
- The rename flow: Name and ID edits are computed against the role as it was when the edit began and settled once when it ends (blur, role or project switch, panel close); a failure is posted to the Team notice row (`team-rename-note`). Keep `renameStart`, `endRename`, `settleRename`, `slugFieldEdit` and the slug error (`RoleInspector.tsx:78-153`, `:386-404`).
- Connection grants go through the `mcp:*` calls (`window.orgai.mcp.list`, `upsert`, revoke), not the project save (`RoleCapabilities.tsx`). `LiveChangeNote` (`part="connections"`, `part="skills"`) and `expectInspectorSave` stay.
- Escape inside the panel returns focus to the node (`RoleInspector.tsx:155-163`). A key repeat never re-applies a choice.
- Keys: `key={role.id}` resets the Model section per role (`RoleInspector.tsx:213`).

## 2. Layout

The panel is the body of the 448 px `.og-dock` card on the Team page (`Team.md` section 2). Top to bottom:

1. Header `.og-rhead`: colour mark (avatar, large), Name input (`.og-title-in.is-sm`), second line "Reports to" with a quiet selector, and a `⋯` ghost button at the right.
2. Tab bar `.og-tabs.is-inset.is-fill`, label "Role settings": About, Model, Access, Teamwork. Four equal tabs.
3. Body `.og-dock-scroll`: one `.og-rpane` per tab (only the active one shown). This is the only scrolling part.
4. Footer `.og-rfoot` (pinned): status "Saved", muted "Changes save as you edit", Undo at the right.

On the `TeamRole` sheet the four panels are drawn side by side as `.og-card.og-dock.og-rsheet` in a 4 + 4 + 4 grid (the fourth wraps). That sheet is a design reference only; the app has one panel.

Sections inside a pane are `.og-rgroup`: a `.og-line` with `h3.og-sect-h` and an optional right-hand control, then content. Rows are `.og-trow` (label, optional hint, control at the right). Disclosures are `.og-det`. No section is a card inside the card (SPEC 6e).

Under 1100 px the dock sits under the canvas and the panel fills the width; 4 tabs stay on one row. Under 760 px controls are 44 px.

## 3. Elements

### 3.1 Header

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Colour mark | `.og-avatar.is-lg` button | role initials (`initials(name)`) on the role colour | | Board label "Change colour" (aria). Not designed what it does. Build as the current non-interactive avatar (`aria-hidden`, `RoleInspector.tsx:180`) unless the owner wants it to jump to Colour on About. |
| Name | `input.og-title-in.is-sm`, label "Name" | `role.name` | | Replaces the "Name" field in "Who it is" (`RoleInspector.tsx:306-316`). Same rename flow. Keep the id `role-name-input` (e2e `live-changes.mjs:175`, `:383`, `:467`) and focus target `role-name-input` (`TeamView.tsx:758`). |
| Reports to | `.og-inl.is-quiet` with caret | "Reports to {manager}" | root role: static text "Top of the team." (`role-reports-to-root`) | A selector listing `parentOptions` (indented by depth, invalid parents disabled) from `lib/roleOps.ts`. Change calls `changeParent` then `onReportsToChanged` (notice "{Role} now reports to {Manager}." with Undo). Keep `role-reports-to`. Replaces the select in "Who it is". The `data-testid=role-subline` text (`roleSubline`) is the string form of this line; keep it on the line. |
| More | `.og-btn.is-ghost.is-sm`, `aria-label` "More: duplicate, move, remove" | `⋯` | | Menu `.og-menu`: Duplicate, Move, Remove (danger). Duplicate and Remove are disabled on the root with the reasons "The root role cannot be duplicated." and "The root role cannot be removed." (`TeamView.tsx:770-780`). Duplicate calls `duplicateRole`. Move focuses the Reports to selector (`roleNodeActions.ts:6`). Remove calls `requestRemove` (`TeamView.tsx:596`): confirm only when the role has reports, then a notice with Undo. This is SPEC section 9 item 14. |

### 3.2 About tab (`og-rpane`, id `role`)

| Element (label) | Type | Shows | Behaviour | Today |
| --- | --- | --- | --- | --- |
| What it does (heading "What it does"; field label "What this role does") | textarea, 2 rows | `role.description`; the seeded sentence "Describe when a manager should delegate to this role." is the placeholder and counts as empty; hint "Managers read this to decide when to hand it work." | `patch({ description })` | `RoleInspector.tsx:198-210`. Board heading "What it does" differs from the code's "What this role does": keep the code's string as the field's accessible label. Keep `role-section-job`. |
| Instructions | textarea, mono, 5 rows | `role.prompt` | `patch({ prompt })`. Link "Open full editor" (text switches to "Close full editor") grows it from 4 to 14 rows and focuses it; `aria-expanded`. Keep `role-prompt-expand`. | `:242-271` |
| Responsibilities | board: list of rows with `×` and an "Add a responsibility" field with Add | `role.responsibilities` | Code today: one textarea, one responsibility per line, leading "-" or "•" stripped, blank lines dropped (`:272-282`). Board: a list. Either writes the same array. Build the list as drawn (each row `×` removes it; Add appends a trimmed non-empty line); keep the same strip rule on Add. The textarea's "One per line" placeholder goes. Open item: confirm the list form (section 11). | `:272-282` |
| Colour | radio group of 8 swatches | `role.color`, one of `ROLE_COLORS` | `patch({ color })`; arrows move the choice, one Tab stop (`:342-369`). Group label "Role color", each `aria-label` "Color {hex}". The board heading says "Colour"; the code says "Color": keep the code's spelling. | `:339-370` |
| Advanced (disclosure `.og-det`) | `details` | closed by default | Holds "ID used in team files" (mono input, hint "Follows the name unless you edit it.", error `role-slug-error` with `role=alert`) and "Preview final prompt" (inert, with "Not available yet."). The code calls the disclosure "Details" (`:371-372`); the board calls it "Advanced". Keep the board's name (a SPEC-level rename is not listed, so this is flagged). Keep `role-details-fold` and `role-preview-prompt`. | `:371-406`, `:283-291` |

### 3.3 Model tab (id `model`)

The Model section is `ModelSection` (`RoleInspector.tsx:438-467`) plus `RoleModelPicker`, `RoleTierChoice`, `RoleModelSentence`, `RoleStaffingControls`, `RoleConcurrency`.

| Element | Type | Shows | Behaviour | Today |
| --- | --- | --- | --- | --- |
| How strong a model | four tier cards `.og-tier-card` in a `radiogroup` "Model tier" | Fast, Standard, Advanced, Most capable (cheapest to most capable; only tiers the connection maps), the exact model id the tier resolves to (mono), a one-line use, and four relative-cost marks (`.og-costmarks`, 1 to 4 on) | Picking writes `{ model, tier }` through `applyModelChoice` (`RoleModelPicker.tsx:295-297`). Nothing is checked while the role inherits or pins an exact model. The cards are hidden until the role's connection is connected and its models are loaded (`:282`). Outline fades between cards (`selection 100 ms`). Cost marks are a fixed rank (1 = Fast, 4 = Most capable), not prices: no figure, so unknown cost is never shown as zero. Keep `role-model-tiers`, `role-model-tier-{tier}`. | `RoleTierChoice`, `RoleModelPicker.tsx:272-304` |
| Sentence under the cards | `.og-hint` | "Runs on Sonnet 5.5. OrgAI chooses how much effort per task." on the board | Real text comes from `roleModelSentenceFor` (`components/team/RoleModelSentence.tsx`, test id `role-model-sentence`). Board string is sample. | `RoleModelSentence.tsx` |
| Model (not on the board) | selector | Inherit from parent (root: "Use the connection default"), one row per tier labelled "Standard (sonnet-5-5)", and "Custom (set below)" or "Exact model (set below)" | `applyModelChoice`; description "Uses {tier} ({model}) from its parent." when inheriting. Keep `role-model`. Not designed: keep, place it as the first row of the list below, labelled "Model". It is the only place to choose Inherit. | `RoleModelPicker.tsx:152-162`, `:236` |
| Exact model | selector, row hint "Leave on Automatic to follow the tier." | "Automatic" (code: "Not set (use the tier above)") or one exact model from the catalog | `applyExactModel`; a model the connection no longer serves shows an invalid message "Not available on {connection}. Choose another model or Not set." Keep `role-exact-model`. Use the code's option text. | `:209-220`, `lib/roleModels.ts:19` |
| Runs on | selector, row hint "The connection this role uses." | "Project default (Claude)" or a pinned connection | Shown only when `showRunsOn`. Change writes `connection` and moves the model with it (the note "Model set to {tier} ({model}) on {connection}." appears under the row and is announced). Root role: a fixed line instead (`role-runs-on-root`). Problem text `role-runs-on-problem`, hint `role-runs-on-hint`. Keep `role-runs-on`. | `:79-149` |
| Connection not connected | replaces the Model and Exact model rows | disabled Model select, "Connect {X} to choose a model." and a button "Open connections" (opens App settings, Connections); or "Choose another Runs on to pick a model."; load failure "Could not load models" with Retry; skeleton while loading | The "Choose an exact model" reveal opens by itself in this case today. Not designed: keep. | `:172-201`, `:226-237` |
| Effort | segmented row when 5 or fewer options, else a selector | Default plus the levels the role's adapter takes. Claude: Default, low, medium, high, xhigh, max (6, so a selector). Codex: Default, low, medium, high (4, a segmented row). | `role.effort` (empty = Default). A saved effort the adapter does not use shows as an extra "{x} (not used on {where})" option with the note `role-effort-unsupported`. Keep `role-effort`. The board draws "Auto, Low, Med, High, Max" (no xhigh, "Auto" for Default, abbreviated names): the code's levels and word "Default" win. | `:240-261`, `shared/defaults.ts:352-354`, `lib/roleModels.ts:119-129` |
| How many at once | stepper `.og-stepper`, role=group | a number 1 to `CONCURRENCY_MAX` or "∞" when unset; readout `role-concurrency-text` ("No limit of its own", "One at a time", "Up to N") | Fewer (aria "Fewer at once") from no limit starts at the maximum; More (aria "More at once", "No limit of its own" at the maximum) at the maximum goes back to no limit; More is disabled while unset. `patch(withConcurrency(...))`. Keep `role-concurrency`, `-less`, `-more`, `-text`, section `role-section-count`. Shown only while `ROLE_CONCURRENCY_SUPPORTED`. | `RoleStaffingControls.tsx:14-53` |
| Staffing limits (disclosure) | `details` | closed | Holds the three staffing selectors below. The code calls it "Staffing details"; the board "Staffing limits": the code's name stays (flagged). Keep `role-staffing-fold`. | `RoleInspector.tsx:457-463` |
| How the model is chosen | selector | "Same as the project (chosen per task)", "Chosen per task", "Always this model" (exact options come from `roleStaffingControls`) | `write(withStaffingMode(...))`. Only when the staffing control is `editable`; otherwise explanation text `role-staffing-explain` and note `role-staffing-note`. Keep `role-staffing-mode`. | `RoleStaffingControls.tsx:107-118` |
| Cheapest model it may use | selector | "Any model", Fast, Standard, Advanced ... | `withMinTier`; only when `showBounds`. Keep `role-staffing-min-tier`. | `:121-130` |
| Most effort it may use | selector | "Up to high (default)", low ... max | `withMaxEffort`; only when `showBounds`. Keep `role-staffing-max-effort`. | `:131-140` |

Spending note: a change to a role's tier, effort or staffing bounds can raise spend (`docs/design/orchestration-efficiency.md`; CLAUDE.md "Run staffing"). The controls write the same fields as today; the Reviewer is needed for any change to ceilings, defaults or the staffing profile, not for restyling.

### 3.4 Access tab (id `access`)

| Element | Type | Shows | Behaviour | Today |
| --- | --- | --- | --- | --- |
| Summary tile | `.og-tile.og-rsum` | status "Can change files and run commands" (amber) when a change group is on; counts "6 tools · 1 service · 1 skill" | Computed from `role.tools`, granted connections and skills. Today this is the chips list `role-use-chips` (chips from `roleUseChips`, plus a dashed chip "Cannot edit files", `role-cannot-edit`) and the sentence from `ToolsSummary` (`RoleCapabilities.tsx:19-37`, `:105-125`). Keep both facts; the dashed chip becomes the status text when no change group is on. | `RoleCapabilities.tsx` |
| What it may do | five switches in `.og-trow` rows | Read files, Change files, Run commands, Browse the web, Plan and message; and "Other tools" when the role has tools outside every group | A switch turns the whole group on or off (`toggleGroup`). A group with only some tools on is a mixed state: show the switch as indeterminate with the words "Some on"; pressing it follows `toggleGroup` (`lib/toolGroups.ts`). Keep test ids `role-tool-group-{id}` (ids `read`, `change`, `run`, `web`, `plan`, `other`) on the switch inputs and `role-tools`, `role-tools-summary`. Each row keeps its description and tool names as a second line (hint), as `RoleToolGroups.tsx:34-42` shows them. | `RoleToolGroups.tsx` |
| "Changes things" tag | `.og-chip.is-warnchip` beside the label | on Change files, Run commands and Other tools (the groups with `elevated: true`) | Replaces the badges "Can change files", "Can run commands", "Can use other tools" (`lib/toolGroups.ts:23`, `:33`, `:56`) with SPEC 13.2's tag. | `RoleToolGroups.tsx:36-40` |
| Choose individual tools | ghost button `.og-btn.is-ghost.is-sm` in the section header | | Opens the per-tool list (one switch per `TOOL_CATALOG` entry, title from `TOOL_HINTS`, `role-tool-{name}`) inline under the five rows (disclosure `role-tools-individual`). The old Edit / Done toggle (`role-edit-tools`) is gone: the switches are always live. | `RoleToolGroups.tsx:63-78`, `RoleCapabilities.tsx:128-136` |
| Tools and services | list `.og-list.is-flush`, section action "Add" (board: "Add from library") | one row per granted connection: logo or tile, name, sub-line, status, actions | Row sub-line today: the access label, "Custom connection", " (waiting for a secret)", " (paused in this project)". Needs sign-in: attention badge (`role-needs-signin`, text from `waitingLabel`) and button "Sign in" or "Set value" (`role-signin`). Remove `×` with label "Remove {service} from {role}" (`role-connection-remove`). More than the shown limit: "and N more. Show all" (`role-services-more`). Add opens the chooser dialog (`role-add-connection`). Empty state offers Add. Connections that need values list separately: "Needs values" badge and "Fill in" (`role-needs-values`, `role-fill-in`, opens the project connection form). Services row keeps `role-service`, `role-services`. | `RoleServices.tsx`, `RoleCapabilities.tsx:139-166` |
| Read / Read and change (per connection) | board: segmented `.og-seg.is-sm` | | Not in the code. Today the access level is a text label from `accessLabel(serverReadOnly(spec))` and belongs to the server, not the role. Build the label as text. Making it a control would change the server's read-only flag for every role that uses it: needs `mcp:upsert` (main) and a decision (section 11). | `RoleServices.tsx:84` |
| Skills | list, section action "Add" | granted skills: name, provenance ("Your library", "This project"), `×` to remove | `RoleSkills` writes `skills` through `onChange` and `expectInspectorSave(project.id, surface, 'skills')`; Add opens the chooser (`role-add-skill`), whose tabs are This project, Your library, On this computer, Found in this repo (`CapabilityChooser.tsx:318-319`). Keep `role-skills`, `role-skill`, `role-skill-remove`. | `components/skills/RoleSkills.tsx` |
| Folders (engagements only) | list; board tag "Engagement only" | the working folder and each reference folder, each with its mode | Today read only: the project folder is "Can write" when the role can edit files, else "Read only"; every reference folder is always "Read only" because every adapter refuses changes there (`lib/roleCapabilities.ts:261-269`). The hint "Reference folders are read only." stays. Build the mode as a non-interactive tag (`role-place` with `data-mode`), not as the board's segmented row: making it editable has no backing field and would contradict the reference-folder rule. Shown only when `engagement`. | `RoleInspector.tsx:221-238` |

The "Engagement only" tag on the board marks a condition; in the app the control is simply absent in code projects. Do not render the tag unless the owner asks (section 11).

### 3.5 Teamwork tab (id `team`)

| Element | Type | Shows | Behaviour | Today |
| --- | --- | --- | --- | --- |
| Can hand work to other roles | switch, hint "Off: it only does the work it is given." | `role.canSpawn` | `onChange({ canSpawn })`. When off, the reports list and the branch disclosure are hidden. Keep `role-can-delegate`. | `RoleDelegation.tsx:68-75` |
| Can hand work back to its manager | switch, hint = the manager's name | whether the manager is in `role.spawnable` | Board control. In the code the manager is never offered: only a manager already ticked shows as a line "Also delegates to its manager {name}." with a Remove button (`RoleDelegation.tsx:128-142`). The switch makes turning it on possible. `withSpawnableToggled(role, managerId)` supports both directions (`lib/roleOps.ts:460-464`), so this is renderer only, but it reverses the stated rule in `delegation.ts` ("the role's manager chain is never offered"); owner to confirm (section 11). Hidden on the root. Any other ticked ancestor stays as its own line "Also delegates to {name}." with Remove (`role-delegate-up-remove-{slug}`). | |
| Its reports (heading "Direct reports" today) | one row per direct report: avatar, name, a three-way segmented row Off / Can use / Always | | Maps two checkboxes onto one row: Off = not in `spawnable`; Can use = in `spawnable`, not in `requiredReports` (`role-delegate-{slug}`); Always = both (`role-required-report-{slug}`, today disabled until "Can delegate to it" is ticked). Setting Always on a report also ticks Can use. `withSpawnableToggled` and `withRequiredReport`. Hint under the list: board "Always: {Role} must involve it before finishing."; code `title` "Every time this role finishes, the team must hand a task to this one." Use the code's wording as the hint. Row `role-delegate-row-{slug}`. Empty state: "No reports yet. Add a role that reports to {name}." with link "Add a report" (`role-add-report`, opens the Add role popover with this role as parent) and `role-delegate-empty`. | `RoleDelegation.tsx:77-115` |
| Roles on other branches (N) | disclosure | each role on another branch; groups by branch ("{head} branch") | Two-option segmented row, Off / Can use only. The board draws Off / Can use / Always here: wrong, because Always ("require") exists only for direct reports in the code (`RoleDelegation.tsx:147-150`). Hint "Delegating across branches skips the roles in between." Opens by itself when any is ticked, with a chip "{n} on other branches". Keep `role-delegate-other`, `role-delegate-other-chip`. | `:144-181` |
| Team rules | two switch rows | "{Manager} must always involve this role before finishing" with hint "Saved on {Manager}." (`role-must-pass`); "Records what it learns in Knowledge" (`role-knowledge-write`) | The first is the same fact as the manager's Always for this role: it writes the manager's `requiredReports` (`withRequiredReport`, `RoleInspector.tsx:172-175`). Shown only when `canRequireReview` (not on the root). The second is engagements only and shows while `ROLE_KNOWLEDGE_WRITE_SUPPORTED`; missing field means on. | `RoleInspector.tsx:409-424` |

### 3.6 Footer

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Saved | `.og-status.is-done` | "Saved" | "Saving…" while a save runs, "Save failed: {message}" on error (`role=status`, `aria-live=polite`) | Driven by `useAppStore.saveStatus` (`components/layout/SaveIndicator.tsx`). The top bar's `save-indicator` is that same component: show it once on the page (SPEC rule 5). Keep `save-indicator` here. |
| Hint | `.og-muted` | "Changes save as you edit" | | Same sentence the engagement header uses (`team-saves-hint` title). |
| Undo | `.og-btn.is-ghost.is-sm` | "Undo" | disabled when there is nothing to undo | Today there is no field-level undo. Undo exists only for structural changes (add, remove, re-parent, import) as the notice-row action (`TeamView.tsx:1024-1050`). Build the footer Undo as that same action (`undoNotice`), disabled when no such notice exists, and say so; a real undo stack for field edits is new work (section 5, section 11). |

## 4. Interactions

| Interaction | Result | Status |
| --- | --- | --- |
| Select a role on the chart | panel shows it, Role tab, About | Exists |
| Tab click or arrow keys | switches pane with `motion-view`; the tab is remembered while the same role stays selected (not remembered across roles: Not designed, default About on a new role) | Changed (new tabs) |
| Type in a text field | `patch` on change; autosave; footer shows Saving… then Saved | Exists |
| Switch, segmented row, stepper, selector | applies at once, no apply button | Exists (SPEC 13.1: choosing applies at once) |
| Pick a tier card | writes model and tier; outline fades | Exists |
| ⋯ then Duplicate, Move, Remove | see header table | Changed (Remove moved from a red button) |
| Remove with reports | confirm dialog `removeConfirmText`, then notice with Undo (the key-repeat guard on the confirm stays) | Exists, `TeamView.tsx:596-625` |
| Sign in on a connection | `signIn(info)`: opens the connector setup or the per-project values form | Exists |
| Add a connection or skill | opens `CapabilityChooser` dialog; focus returns to the Add button after (`focusId`) | Exists |
| Escape | returns focus to the role node (unless a dialog or popover in the panel owns it) | Exists, `:155-163` |
| Footer Undo | runs `editUndo.current` | Changed (new place; scope per section 3.6) |

Spending guards: none are bypassed. No control here starts a run. Changing a tier or effort changes later spend only.

## 5. New functionality

| Item | Needs |
| --- | --- |
| Four tabs, footer, header ⋯ menu, tier cards with cost marks, segmented rows, stepper restyle, "Changes things" tag, "Can hand work back to its manager" switch | Renderer only |
| Responsibilities as a list | Renderer only (same `string[]`) |
| Footer Undo bound to the latest-change notice | Renderer only |
| Footer Undo for any field edit | New store work (an undo stack over `updateRoles`); not designed; out of this change unless the owner asks |
| Per-connection Read / Read and change as an editable control | Shared types are fine (`serverReadOnly` is already a server field) but needs main (`mcp:upsert`) and changes every role that uses the server; not designed; build as a label |
| Editable folder access | No backing field; do not build |

CLAUDE.md rules: untrusted text (imported agent and skill text, connection names, instructions from imported agents) is plain text; a change that can raise spend (tier, effort, staffing bounds, concurrency) written through the existing fields needs no new gate but any change to defaults or ceilings needs the Reviewer; a decision card never takes focus from a text field; the renderer sees only normalized data.

## 6. Copy

Strings below are exact. Where the board and the code differ and SPEC lists no rename, the code's string is used.

| Where | Board | Code | Use |
| --- | --- | --- | --- |
| Tab names | About, Model, Access, Teamwork | none (sections) | board |
| About heading | What it does | What this role does | code label as field name; board as the group heading (flag) |
| Colour | Colour | Color | code |
| Advanced disclosure | Advanced | Details | board (flag) |
| Staffing disclosure | Staffing limits | Staffing details | code |
| Effort default | Auto | Default | code |
| Effort levels | Low, Med, High, Max | low, medium, high, xhigh, max (labels via `effortView`) | code |
| Add buttons | Add from library | Add (with aria "Add a connection to {role}") | code; the chooser has more tabs than the library |
| Footer | Saved, Changes save as you edit, Undo | Saving…, Saved HH:MM, Save failed | board plus code states |
| Tier names | Fast, Standard, Advanced, Most capable | same in the renderer (`lib/tierWords.ts`); shared labels are Top, Deep, Everyday, Fast (`src/shared/types.ts:84-89`) | board names; owner decision to confirm app-wide |
| Tier one-liners | Quick, simple steps / Most everyday work / Hard or risky work / When nothing else will do | shared hints: "Cheap and quick, lookups and summaries" etc. (`types.ts:85-88`) | board (new element); flag |
| Always hint | Always: Implementer must involve it before finishing. | title "Every time this role finishes, the team must hand a task to this one." | code |
| Tag | Changes things | Can change files, Can run commands, Can use other tools | board (SPEC 13.2) |
| Responsibilities | list with "Add a responsibility" | textarea placeholder "One per line" | board |

Sample role names, models and folders on the boards (Implementer, Sonnet 5.5, birch-street-clinic) are invented.

## 7. Motion

SPEC 14.4 "Team": tab body fades in with a 4 px rise (`motion-view`, keyed by tab); the tier outline fades in 100 ms (`selection`); the ⋯ menu pops (`motion-pop`). Disclosures open by height (`motion-collapse`). Reduced motion stops all of it.

## 8. Accessibility

- Tab bar: `nav` with `aria-label="Role settings"`, tab buttons with `aria-selected`, panes as `tabpanel`. Arrow keys move between tabs.
- Name has the label "Name"; the Reports to selector has the label "Reports to".
- Tier cards: `radiogroup` "Model tier", each `role=radio` with `aria-checked`; cost marks have `aria-label` "Relative cost N of 4".
- Stepper: `role=group` "How many at once", buttons "Fewer at once" and "More at once", polite readout.
- Switches: `role=switch` with `aria-checked`, name = row label; the mixed state is announced as "Some on".
- Colour group: `radiogroup` "Role color", one Tab stop, arrows move.
- Segmented rows are `radiogroup`s named by their row label.
- The footer status is `role=status`, polite.
- Keyboard: Escape returns to the node; Tab order is header, tabs, active pane, footer.
- "Changes things" is text, never colour alone.

## 9. Tests

e2e: `e2e/team.mjs` is the main driver: `role-reports-to` (`:82`), `role-reports-to-root` (`:132`), `role-concurrency*` (`:95-110`), `role-section-*`, `role-model*`, `role-tool-group-*`, `role-service`, `role-skill*`, `role-must-pass`, `role-required-report-`, `role-delegate-other`, `role-staffing-fold`, `role-preview-prompt`, `role-signin`, `capability-*`. `e2e/multi-provider.mjs` (`role-runs-on*`, `:50-259`). `e2e/live-changes.mjs` (`#role-name-input`). `e2e/context-menus.mjs`, `e2e/import.mjs`.

Selectors that must change in the same commit:

- `team.mjs:1130` and `:1145` click a panel button named "Remove" inside `.team-panel-pane`: they must open the ⋯ menu first, then choose Remove.
- `team.mjs:91` reads `.role-inspector .ri-heading h2`: the name is now an input.
- `.role-inspector`, `.ri-*`, `.re-*`, `.role-*` class selectors in all scripts.
- Anything expecting `role-edit-tools` (removed) or the "Details" disclosure name.
- Anything that expects the Model section and the staffing fold nested under "Choose an exact model" (`role-model-advanced`): the reveal is gone; Exact model, Runs on, Effort and Staffing limits are direct rows.
- Tests that read every section on one scroll must now switch tabs first.

Unit tests beside the code that stay valid: `lib/roleOps.test.ts`, `roleStaffing.test.ts`, `roleModels.test.ts`, `roleConnection.test.ts`, `roleModelSentence.test.ts`, `roleCapabilities.test.ts`, `delegation.test.ts`, `toolGroups.test.ts`, `roleAvatarContrast.test.ts`. New pure helpers (effort row type by option count, three-way report state from `spawnable` and `requiredReports`) need unit tests.

## 10. Done when

- [ ] The four tabs match `../screens/TeamRole.dark.jpg` and `.light.jpg`, and the live panel matches `Team`, `Team.tab-model`, `Team.tab-access`, `Team.tab-team`, at 1440 px and 760 px.
- [ ] Every field in the table of section 3 exists in the tab named, with its test id.
- [ ] The control rule holds: on or off is a switch, two to five exclusive options are a segmented row, longer lists are a selector. Check effort (6 options on Claude), reports (3), other-branch roles (2).
- [ ] Remove is only in the ⋯ menu and on the node toolbar and role menu; no red button in the panel.
- [ ] The footer shows Saving…, Saved and Save failed truthfully; Undo is disabled when nothing can be undone.
- [ ] Rename and ID edits still settle once, with the failure in the notice row.
- [ ] Nothing from `RoleInspector.tsx` layout remains; typecheck, unit suite and `team.mjs`, `multi-provider.mjs`, `live-changes.mjs` pass.

## 11. Not designed or not verified

Not designed: keep today's behaviour.

- The Model select with Inherit (placed as a row, section 3.3).
- Not-connected, loading and load-failure states of the Model tab.
- `LiveChangeNote` placement under Tools and services and Skills.
- "Show all" for more than the shown number of connections; the "Needs values" list.
- Every dialog the panel opens: the capability chooser (`CapabilityChooser`), add-service, connector setup, remove confirm.
- The mixed state of a tool switch (drawn nowhere).
- Remembering the last tab across roles.
- Per-role Escape and focus return.

Open questions for the owner:

1. Tier names: board Fast / Standard / Advanced / Most capable against the shared labels Top / Deep / Everyday / Fast. The renderer already uses the board names in the Team editor, import and kit (`lib/tierWords.ts`, decision 8). Confirm them app-wide or only here.
2. "Can hand work back to its manager" as a switch reverses today's rule that the manager is never offered.
3. Footer Undo scope: latest structural change only, or a field-level undo (new work).
4. Per-connection Read / Read and change: read-only label (default here) or an editable control that changes the server for every role.
5. "Engagement only" tag: a design annotation (default: not rendered) or a shown tag.
6. Responsibilities list against today's one-per-line textarea.
7. Avatar button "Change colour": decorative (default) or jump to Colour.

Not verified: the exact options `roleStaffingControls` returns for each adapter and project (read the fold, not the helper); `CONCURRENCY_MAX` value (`ROLE_MAX_CONCURRENT_LIMIT` was not read); keyboard behaviour of the new `.og-seg` rows against the existing `SegmentedControl` (arrow keys, `role=radiogroup`).
