# New project (`NewProject`)

> The dialog that makes a code project or an engagement: pick the kind, say what it is, choose a folder, choose how the team starts.

| | |
| --- | --- |
| Screens | `../screens/NewProject.dark.jpg`, `../screens/NewProject.light.jpg` |
| Reference markup | `../reference/NewProject.html` |
| Generator | `../source/p-pages.mjs:213-223` (`NEWPROJECT`), `:255` (board entry) |
| Replaces | `src/renderer/src/components/dashboard/NewProjectDialog.tsx` (85 lines, the shell) and the layout of `NewProjectForm.tsx` (1056 lines); the `.project-form`, `.project-kind*`, `.import-choice`, `.form-*` styles in `styles/onboarding.css` and `styles/dashboard*.css` |
| Build stream | P11 New run and New project, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![New project, dark](../screens/NewProject.dark.jpg)

## 1. What it replaces

This page replaces the existing New project dialog. Do not keep the old layout, classes or components beside it.

Today: `NewProjectDialog` wraps `NewProjectForm` (`variant="dialog"`) in a `Dialog` (`title="New project"`, `size="lg"`, `testId=new-project-dialog`). `NewProjectForm` (`variant` `card`, `dialog` or `inline`; the card form is first launch and the empty Dashboard) is one long form: "What is this project for?" with two kind cards and a "How they differ" table, then for a code project a segmented "Project type" (New idea / Existing code / From GitHub), then the fields of the chosen mode, then "How should the team start?", then a connection select, then the submit row.

The design changes the dialog's look and one thing in content: the comparison table (`KIND_DIFFERENCES`, `NewProjectForm.tsx:51-55`, the `project-kind-diff` details) becomes one line under each kind tile (SPEC section 7: "The comparison table becomes one line under each kind tile"). The rest is the same form, restyled, with the same logic.

Kept (logic, all in `NewProjectForm.tsx` and its libs): kind state with the last-used kind (`readLastProjectKind`), mode state, the draft parked while the user visits App settings (`parkedDraft`, `:124-130`, `:979-990`), `window.orgai.projects.checkPath` checks, `pickDirectory`, the clone session (`repoCloneSession`, `RepoStartPanel`), repository bridge ("Clone it instead"), the found-team panel (`TeamFoundPanel`), template choice (`lib/agentImport.ts`), `createProject`, `startSetup`, `requestImport`, `remapModels` for a picked connection (`:504`), the live-region announcer `new-project-status`, the stop-cloning confirm in the dialog shell (`NewProjectDialog.tsx:17-39`), focus into the kind choice on open (`:46-62`) and back to the opener on close (`:65-76`).

## 2. Layout

A dialog (`.og-card.og-dialog`, `role=dialog`, `aria-label` "New project") centred over the page; on the board 760 px wide. Top to bottom:

1. Title row `.og-card-h`: `h2` "New project", spacer, ghost small "Close".
2. Body `.og-card-b` (12 px gap): the mode switch `.og-seg`; two kind tiles in `.og-auto` with `--min: 200px` (two columns, one column under about 460 px); field "What do you want to build?"; field "Folder" (input and button); field "How should the team start?" with a `.og-seg`.
3. Footer `.og-dialog-foot`: ghost "Cancel" and primary "Create project", right-aligned.

The body scrolls when the dialog is taller than the window; the title row and footer stay (as the existing form's sticky submit row does, `e2e/lib.mjs:563`). The `card` and `inline` variants (first launch, empty Dashboard) use the same fields without the overlay; they are specified by the first-launch spec, not here.

Order deviation. On the board the mode switch (New idea / Existing code / From GitHub) sits above the kind tiles. In the code the switch applies only to a code project and appears after the kind choice (`NewProjectForm.tsx:678-690`; an engagement always works on an existing folder, `:147`). Build the code's order: kind tiles first, then the switch (shown only for Code project). Flag for the owner.

## 3. Elements

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Title | `.og-card-h h2` | "New project" | | Dialog title. |
| Close | `.og-btn.is-ghost.is-sm` | "Close" | | Same as Cancel and Esc: `onClose`. While a clone runs it asks "Stop cloning?" first (title; body "Closing stops the clone and removes what it wrote." or, for a fork, "...A fork already made stays on your GitHub account."; buttons "Stop and close", "Keep cloning"; `repo-clone-stop-confirm`). |
| Kind tiles | `.og-tile` (`is-selected`), native radios inside | "Code project" and "Engagement", each with one line | selected outline; disabled while cloning or pending (`fieldset disabled`) | Radio group "What is this project for?" (legend kept for screen readers). Selecting sets `projectKind`. Keep `project-kind`, `project-kind-option[data-kind=code|engagement]` and the `input[type=radio]` inside (`e2e/lib.mjs:616`). First launch: none picked; afterwards the last kind used. Board lines: "The team works in a repository and leaves commits." and "The team works from documents and leaves files and notes." Code lines today: "Software in a repository. Agents change the code and run tests." and "Research, analysis and documents. Agents read your material and write in one folder." (`NewProjectForm.tsx:38-49`). Use the board lines, since they replace the table; flag (the table also said where the team works and that an engagement adds a Knowledge tab). |
| How they differ | none | | Removed. |
| Mode switch | `.og-seg` | "New idea", "Existing code", "From GitHub" | `is-active`; disabled while cloning | `SegmentedControl` "Project type"; radios named by the labels (`e2e/lib.mjs:617`). Code project only. |
| Name | `.og-field`, `.og-input` | label "Name"; placeholder "My app" (New idea) or "Defaults to the folder name" (Existing code) | | Not on the board. Not designed: keep, place it first in the field group. `nameField`, `:597-601`. |
| What do you want to build? | `.og-field` textarea (`np-what`) | placeholder on the board "A small API for shared notes"; code placeholder "The idea, who it is for, stack, constraints, must-haves." (5 rows) | | New idea only (`kind === 'new'`). Writes `brief`. Keep the code's placeholder (the board's is a sample). |
| Folder | `.og-field` with `.og-line`: input (`np-folder`, mono) and button | board label "Folder", button "Choose". Code: "Folder to create it in" (New idea, hint "Created if it does not exist."), "Repository folder" (Existing code), button "Browse" with a folder icon | invalid, error, info, warn lines | `pickDirectory` on the button; path checked as typed (`checkPath`, 300 ms debounce); messages: `repo-bridge` with "Clone it instead", `agents-found`, `already-project` ("This folder is already a project: {name}."), blocking errors with `role=alert`. Use the code's labels ("Browse"; the label per mode); the board's "Folder" and "Choose" differ (flag). |
| From GitHub panel | `RepoStartPanel` | repository address, destination, Fork or Clone, progress, Cancel clone, result line | clone running, done, error | Not on the board. Not designed: keep, shown in place of the Folder field when From GitHub is selected. Keep `repo-clone`, `repo-clone-cancel`, `repo-clone-progress-label`, `repo-mode-fork`, `repo-cloned-line`, `repo-clone-error`, `repo-destination-error`, `repo-offer`, `repo-use-cloned`. Clone progress: the bar fills in 260 ms (SPEC 14.4). |
| Existing code extras | `TeamFoundPanel`, optional brief | "Anything the Architect should know? (optional)" with placeholder "e.g. areas to leave alone, or conventions not written down." | | Not designed: keep, below the folder field. |
| Engagement fields | fields | "Who or what it is for (optional)" (`new-project-client`), "Folders the team may read (optional)" (list, path input, Browse, Add; hint; `new-project-ref-row`, `new-project-ref-input`, `new-project-ref-browse`, `new-project-ref-add`, `new-project-ref-error`), "What is the engagement about? (optional)" (placeholder "What it is for, who it is for, what the team must not touch.") | | Not on the board (it draws the Code project state). Not designed: keep, shown when Engagement is selected. |
| How should the team start? | `.og-field` with `.og-seg` | board: "Recommend a team", "Use a template", "Skip AI setup" | | The code's choice (`choice`, radios in `fieldset setup-choice`): "Set up with the Architect (recommended)" (engagement: "Start with the setup interview (recommended)"), "Start from a template" with a template select (`new-project-template`, groups "Other kinds"), "Start with the default chart" (engagement: "Start with the standard team"), and, when agent files exist, "Import the N agent(s) (review first)" and "Let the Architect set up (it sees the agents)"; when a team is found in the folder: "Use the team in this folder" with the checkbox "Let the Architect review the team instead". With no templates and no agents it is one checkbox "Set up with the Architect (recommended)" (`architect-setup`, description "Off: the default roles, no interview."). Mapping: Recommend a team = Architect; Use a template = template; Skip AI setup = default chart. Import and "use the team" are not on the board. Not designed: keep, as further segments or rows when they apply. Keep `setup-choice`, `setup-choice-template`, `architect-setup`, `team-architect`. Hint under Template: "The Architect is skipped. Run setup later from the Live tab." (engagement: "The setup interview is skipped. Run it later from the Live tab."). Segmented has up to 5 options when agents are found: above the control rule's five, so use a selector then. |
| Mock adapter | checkbox | "Use the mock adapter (no tokens are spent)" (`use-mock`) | only when `mockAvailable` | Not designed: keep. |
| Connection | select (`new-project-connection-select`, groups "Built in" and "Proxies") or a static line | label "Connection"; hint "Roles use this connection's models." or the proxy tier note; link "Manage connections" (`new-project-connection-change`) | | Not on the board. Not designed: keep, below the start choice. Visiting App settings parks the draft. A picked connection is applied after creation with `remapModels`. |
| Extras error | `.og-hint` / alert | "The project was created, but not everything was saved. {message} Set the rest in its settings." (`new-project-extras-error`) | | Keep. |
| Cancel | `.og-btn.is-ghost` | "Cancel" | | Same as Close. |
| Create project | `.og-btn.is-primary` (`new-project-submit`) | board: "Create project" | label varies, loading, aria-disabled with a reason | The label is `setupSubmitLabel`: "Create project", "Create from template", "Create project and review import", "Create and start setup", "Create and start interview" (engagement); busy: "Creating…", "Scanning and starting the Architect…", "Starting the interview…"; with an existing project "Open {name}"; after a partial save "Open project". A blocked submit stays focusable (`aria-disabled`) and its reason is the hint `why` beside it. Code labels win. A second button "{label} anyway" appears for a folder that already holds a team files project. |

## 4. Interactions

| Interaction | What it does | Status |
| --- | --- | --- |
| Open | from the Dashboard's "New project" button (`new-project`), from the sidebar "+" beside Code projects or Engagements (SPEC section 13.1; the "+" would open this dialog with the kind preselected), or the empty-state card | Exists for the button; the sidebar "+" with a preselected kind is New (renderer only) |
| Choose a kind | sets `projectKind`, clears the error; fields below change by height (`motion-collapse`) | Exists |
| Choose a mode | sets `pickedKind`; fields change | Exists |
| Type or Browse a folder | checks the path (`projects.checkPath`), shows found agents / team / duplicate / errors | Exists |
| Choose how the team starts | sets `choice` | Exists |
| Create project | `createProject` then, by choice: `startSetup` (Architect or interview), `requestImport`, apply a template, or open the project; selects the project and opens Team or the run view (`:420-450`); a picked connection is remapped | Exists |
| Cancel, Close, Esc | closes; while a clone runs it asks first; focus returns to the opener | Exists |
| Manage connections | parks the draft and opens App settings, Connections | Exists |
| Enter in a field | submits (form `onSubmit`) | Exists |

Spending: "Create and start setup" starts the Architect, which uses the plan; the label says so ("start setup"). No caps are bypassed. Creating a project does not run anything otherwise.

## 5. New functionality

| Item | Needs |
| --- | --- |
| One line under each kind tile replacing the table | Renderer only |
| Sidebar "+" opens the dialog with a kind preselected | Renderer only (a kind argument to the opener) |
| Restyle | Renderer only |

## 6. Copy

Board strings: "New project"; "Close"; "New idea"; "Existing code"; "From GitHub"; "Code project"; "Engagement"; "The team works in a repository and leaves commits."; "The team works from documents and leaves files and notes."; "What do you want to build?"; "Folder"; "Choose"; "How should the team start?"; "Recommend a team"; "Use a template"; "Skip AI setup"; "Cancel"; "Create project".

Differences from the code (code wins unless noted):

| Board | Code | Use |
| --- | --- | --- |
| "Folder" | "Folder to create it in" / "Repository folder" | code |
| "Choose" | "Browse" | code |
| "Recommend a team" / "Use a template" / "Skip AI setup" | "Set up with the Architect (recommended)" / "Start from a template" / "Start with the default chart" | code (the board names are shorter; owner may prefer them) |
| Kind lines | "Software in a repository. Agents change the code and run tests." / "Research, analysis and documents. Agents read your material and write in one folder." | board (they replace the table); flagged |
| "Create project" | varies by choice | code |
| Placeholders "A small API for shared notes", folder "~/code/harbor-notes-api" | samples | placeholder per code ("The idea, who it is for, stack, constraints, must-haves."); the folder example is `examplePath` |

## 7. Motion

SPEC 14.4 New project: the dialog rises 8 px and scales from 96% while the backdrop fades in, and leaves by fading in 100 ms (`dialog`); the kind outline fades across (`selection 100 ms`) and fields that differ open and close by height (`motion-collapse`); the clone bar fills in 260 ms and the status text changes in place. Reduced motion removes it.

## 8. Accessibility

- `role=dialog` with a label; focus lands on the checked kind radio (or "Cancel clone" while a clone runs) and returns to the opener on close.
- Kind tiles are radios in a fieldset with a legend; the tile's text is the radio's label and description (`aria-labelledby`, `aria-describedby`). The mode switch is a radio group named "Project type". Selected is outline plus the radio state, never colour alone.
- Every field has a label; errors are `role=alert` and linked with `aria-describedby`; the live region `new-project-status` announces mode changes ("From GitHub. The repository address is filled in.").
- A blocked submit stays focusable and its reason is read (`aria-describedby` to `why`).
- Esc closes; Enter submits; a held Enter does not create two projects (the busy state disables the button).
- 44 px targets under 760 px.

## 9. Tests

e2e: `e2e/lib.mjs` `pickSetup` (`:543-570`: `architect-setup` checkbox label "Set up with the Architect" or "Start with the setup interview", or `setup-choice` radios `value=default|architect`) and the create-project helper (`:611-640`: `project-kind-option[data-kind=code] input[type=radio]`, `getByRole('radio', { name: 'New idea' | 'Existing code' })`, `input[placeholder="My app"]`); `e2e/clone-start.mjs` (`new-project-dialog`, `new-project-status`, `new-project-submit`, `repo-clone`, `repo-clone-cancel`, `repo-clone-progress-label`, `repo-mode-fork`, `agents-found`, `setup-choice`, `project-kind-option`); `e2e/import.mjs` (`architect-setup`, `setup-choice`, `agents-found`, `project-kind-option`); `e2e/context-menus.mjs` (`new-project-client`, `project-kind-option`); `e2e/dashboard.mjs`; and every script that makes a project through `pickSetup` (CLAUDE.md): `engagement*.mjs`, `knowledge*.mjs`, `team-files.mjs`, `folder-trust.mjs`, `project-connection.mjs`, `live-changes.mjs`, `usage-app.mjs`, `layout.mjs`, `limits-checks.mjs`, `seed-review.mjs`.

Because the dialog keeps native radios, labels, placeholders and test ids, these scripts should run unchanged. Update them only where they select the removed "How they differ" details, the `.project-form` or `.project-kind-option` classes, or the labels "Browse" and "Folder to create it in" if the design copy is chosen instead. Unit tests: `lib/agentImport.test.ts`, `lib/repoStart.test.ts` stay valid.

## 10. Done when

- [ ] The dialog matches `../screens/NewProject.dark.jpg` and `.light.jpg` at 760 px and at a narrow window.
- [ ] The comparison table is gone; each kind tile has one line.
- [ ] Every field of every mode in section 3 still works, with its test id, for Code (New idea, Existing code, From GitHub) and Engagement.
- [ ] Clone, found-team, import, template, connection and mock options still work and still park the draft on the App settings round trip.
- [ ] Stop-cloning confirm, focus in and out, and the live announcements are kept.
- [ ] Nothing from the old form layout remains; typecheck, unit suite and `clone-start.mjs`, `import.mjs`, `dashboard.mjs`, `context-menus.mjs` pass.

## 11. Not designed or not verified

Not designed: keep today's behaviour.

- Engagement mode, Existing code, From GitHub and clone-running states (the board draws Code project, New idea only).
- Name, connection select, mock checkbox, found-team panel, import and "use the team" choices, partial-save and blocked-submit states, the "{label} anyway" button.
- The `card` and `inline` variants (first launch, empty Dashboard).
- The sidebar "+" entries (drawn in `Main` and `Sidebar`), including how they preselect a kind.
- Light screen only for the resting state.

Open questions: kind-line copy against the table content that is lost (where the team works, the Knowledge tab); the board's shorter names for the three start choices; order of the mode switch and the kind tiles.

Not verified: the engagement field order (read from label greps at `NewProjectForm.tsx:700-775`, not in full); whether `showConnectionSelect` shows for one connection only (`:954`, condition not read); the exact `Dialog` close button (the shell's own close affordance against the board's "Close" ghost button).
