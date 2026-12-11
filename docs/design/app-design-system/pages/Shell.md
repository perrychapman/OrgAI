# App shell (sidebar, top bar, context row, account row) (`Shell`, drawn on every board; drag on `SidebarDrag`)

> The frame every page sits in: a sidebar with two project groups and nested sessions, a top bar with back and forward, project tabs, a context row, and the account row. It is not a board of its own; this spec reads it from the shell that repeats in every reference page, plus `SidebarDrag`.

| | |
| --- | --- |
| Screens | `../screens/Main.dark.jpg`, `../screens/Main.light.jpg` (global top bar), `../screens/Project.dark.jpg`, `../screens/Engagement.dark.jpg` (project top bar), `../screens/SidebarDrag.dark.jpg`, `../screens/SidebarDrag.light.jpg` |
| Reference markup | `../reference/Main.html` (sidebar, global top bar), `../reference/Project.html` (project top bar), `../reference/Engagement.html`, `../reference/SidebarDrag.html` |
| Generator | `../source/site.mjs` (`side`, `proj`, `sub`, the top bar helpers), `../source/p-pages.mjs` (`SIDEBAR_DRAG`, line 227 on), `../orgai.css` sections 2, 19 and 27 (`.og-side`, `.og-top`, `.og-hist`, `.og-sub`, `.og-grip`, `.og-dropline`) |
| Replaces | `src/renderer/src/components/Sidebar.tsx` (820 lines), the project top bar in `src/renderer/src/App.tsx:255-312`, the per-view `.topbar` blocks (`App.tsx:255`, `views/DashboardView.tsx:275`, `views/UsageView.tsx:514`, `views/SchedulesView.tsx:191`, `views/AppSettingsView.tsx:395` and `:464`), `lib/clientGroups.ts` (its grouping), `styles/shell.css` `.sidebar`, `.nav-*`, `.topbar*`, `.kind-chip*` |
| Build stream | F6 Shell, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![Shell, dark](../screens/Main.dark.jpg)

## 1. What it replaces

This shell replaces the existing sidebar and top bar. Do not keep the old layout, classes or components beside it: the old `.sidebar`, `.nav-item`, `.nav-client-*`, `.topbar`, `.project-topbar`, `.kind-chip` and `.topbar-settings` rules are removed, not kept.

What is in the app today:

| Part | Where | Today |
| --- | --- | --- |
| Sidebar | `components/Sidebar.tsx` | Brand lockup with a collapse button (`:467-498`), Search or jump to (`:500-519`), Main nav Home, Inbox, Chat (`:521-626`), Helpers (`:628-631`), one "Projects" heading with one + button (`:632-635`), the project list (`:636-696`), the app nav Usage, Schedules, Settings (`:698-735`), the account row (`:737-792`), project and run context menus (`:794-815`), a resize handle (`:817`). |
| Project grouping | `lib/clientGroups.ts:48-67` and `Sidebar.tsx:444-696` | Engagements are grouped by client (a collapsible header per client, an "Other" or "Engagements" group) and code projects sit under a quiet "Code" label. Headers show only with two or more clients, or with both kinds present. Collapse state is saved under `orgai.sidebarClientGroups` (`clientGroups.ts:7`). |
| Project order | `src/main/store/projects.ts:839-842`, `useAppStore.ts:1798`, `Sidebar.tsx:431` | `projects:list` returns projects sorted by `updatedAt`, newest first. A new project is put first in the store. The sidebar renders that order. There is no stored order and no drag. |
| Sessions | `Sidebar.tsx:303-424` | Open runs of a project nest under it (`ul.nav-runs`, `data-testid=nav-run`), with a Show/Hide toggle per project and a run context menu (Open, Open in new window, Close). |
| Top bar | `App.tsx:255-312` | Project pages only: name `h1`, kind chip, folder chip, tabs, spacer, folder-trust pointer, "Needs you · N" button, save indicator, "Project settings" button. Global pages draw their own `.topbar` with an `h1` (files above). |
| Navigation history | none | There is no back, forward or history of any kind. Searched `src/` for goBack, history stacks, `app-command` and Alt+Arrow handlers: none. Navigation is store state in `useAppStore`: `view` (`useAppStore.ts:125`, 13 values), `selectedProjectId`, `activeRunByProject`, `draftPage`, `projectSettingsPane`, `usageFilters`, changed by `setView` (`:1717`), `selectProject` (`:1703`), `openRun`, `focusRun`, `openUsage` (`:1745`), `openSchedules`, `jumpToDecision`, `openOutputItem`, `openProjectHome`, `openAssistant` and others. |

Kept as it is (behaviour, hooks, ids): every store action and IPC call above; the rail at 1180 px or less and Ctrl/Cmd+B (`App.tsx:105-117`, `lib/useSidebarCollapsed.ts`, key `orgai.sidebar`); Ctrl/Cmd+K palette (`App.tsx:119-137`) and Ctrl/Cmd+Shift+N (`:139-150`); the skip links (`App.tsx:221-236`); `document.title` rules (`App.tsx:154-166`); the project row and run row context menus; the "Needs you" popover list of everything waiting (`Sidebar.tsx:560-626`); the Appearance "Activity dots" switch (`sidebarActivityDots`, `Sidebar.tsx:128`); the update notice (`UpdateNotice`); the dev and mock badges; the folder-trust pointer; the save indicator.

## 2. Layout

Source: `../orgai.css` sections 2 and 19; `../SPEC.md` section 2.

| Region | Class | Spec |
| --- | --- | --- |
| App frame | `.og` | `100vh`, no overflow. Two columns: sidebar, main. |
| Sidebar | `.og-side` | 232 px. Flex column, 14 px gap, 12 / 8 padding, glass fill, right hairline. Scrolls on its own (`overflow-y: auto`, css line 298). Rail of 56 px at window widths of 1180 px or less: labels, counts, the kbd hint and `.og-sub` rows are hidden (css lines 267-271, 552). At 760 px or less it becomes a horizontal strip (css 277-281). |
| Main | `.og-main` | The one page scroller, `min-height: 0; overflow-y: auto`. The top bar is sticky inside it (`.og-top { position: sticky; top: 0 }`). Under 760 px the whole page scrolls as one and the top bar is not sticky. |
| Top bar | `.og-top` | Min height `--topbar-h` (48 px; `e2e/layout.mjs:364` asserts 48). 24 px side padding (14 px under 760 px). Left to right: `.og-hist` (back, forward), `h1`, optional chip and `.og-tabs`, `.og-spacer`, right-hand items. |
| Context row | `.og-ctx` | Min 44 px, wraps. Status sentence `.og-sum`, filters, `.og-spacer`, actions (at most one primary). Page-owned; its content is in each page spec. |
| Page | `.og-page` | Padding 12 / 24 / 32, max 1320 px (`is-narrow` 860, `is-full` none). Page-owned. |

Sidebar order, top to bottom (from `../reference/Main.html`):

1. `.og-brand` (mark and "OrgAI").
2. `.og-jump` "Search or jump to" with `.og-kbd` "Ctrl K".
3. `nav[aria-label=Main]`: Home, Needs you (count), Chat.
4. `nav[aria-label=Helpers]`: label "Helpers", Tools helper, Skills helper.
5. `nav[aria-label="Code projects"]`: label "Code projects" with a + link, then project rows with their sessions.
6. `nav[aria-label=Engagements]`: label "Engagements" with a + link, then project rows with their sessions.
7. `nav.og-side-foot[aria-label=App]` (pushed to the bottom with `margin-top: auto`): Usage, Schedules, Settings.
8. `.og-account`.

## 3. Elements

### Sidebar

| Element | Classes | Shows (data and where it comes from) | States | Behaviour |
| --- | --- | --- | --- | --- |
| Brand | `.og-brand`, `.og-mark` | `BrandLockup` (`components/layout/BrandLockup.tsx`), dev-build badge, mock badge (`Sidebar.tsx:467-498`) | rail hides the word | Not on the board: the collapse button `sidebar-toggle` (`Sidebar.tsx:498`) stays, placed at the right of the brand row. Not designed. |
| Search or jump to | `.og-jump`, `.og-kbd` | Text "Search or jump to", `paletteShortcut().text` (`Sidebar.tsx:218`) | rail shows the icon only | Opens the command palette (`onOpenPalette`). Test id `sidebar-search`. |
| Home | `a` in `nav[Main]`, `.is-active` | Home icon, "Home" | active when `view === 'projects'` | `setView('projects')`. Test id `nav-home`. |
| Needs you | same, `.og-count.is-needs.og-right` | Bell icon, label, `needsCount` (`Sidebar.tsx:199-201`) | active on `view === 'inbox'`; count hidden at 0 | `setView('inbox')`. Test id `nav-inbox`, count `nav-inbox-count`. Label changes from "Inbox" to "Needs you" (SPEC section 9 item 9 waits for the owner's yes; ids stay). The popover row `needs-you-row` / list `needs-you-list` is not on the board: keep it next to the row (Not designed). The count pings once when it rises (`useBellCue`). |
| Chat | same | Message icon, "Chat" | active when the Chat assistant is open | `openAssistant('quick')` (`Sidebar.tsx:453-465`). Test id `nav-assistant` with `data-id=quick`. |
| Helpers label | `.og-nav-label` | "Helpers" | hidden in the rail | none |
| Tools helper, Skills helper | `a` | `ASSISTANT_NAMES` (`lib/assistants.ts:35-39`): "Tools helper" (`harness`), "Skills helper" (`skills`) | active when open; a decision count shows as the Needs you count | `openAssistant(id)`. Test id `nav-assistant`, `data-id`. |
| Group label | `.og-nav-label` | "Code projects" or "Engagements" | hidden in the rail | New: two fixed groups replace the client groups (section 4, section 5). |
| Group + | `a.og-right` | plus icon, `aria-label` "New code project" / "New engagement" | | Opens the New project dialog on the matching kind. Today one button `nav-new-project` "New project or engagement" (`Sidebar.tsx:634`). Test id `nav-new-project` stays on the code group's button; the engagement one is new (`nav-new-engagement`, proposed). |
| Project row | `a`, `.og-grip`, `.og-dotm`, `.og-nl`, `.og-count.is-needs` | Project name; one status mark (`projectStatus` `st.dot`, `Sidebar.tsx:314-316`; `is-working`, `is-needs`, none); at most one Needs you count (`st.decisions`) | `.is-active` when the project is current on one of its own tabs (`Sidebar.tsx:317`) | Click opens Project home (`openProjectHome`). Right-click or Menu key opens the project menu (Open, New run, Open folder, Project settings). Test id `nav-project`, `data-name`. Grip shows on hover. |
| Session row | `a.og-sub`, `.og-dotm` | `R15 · Rename the notes route`: `runTag` and `displayRunName` of the run's chain (`Sidebar.tsx:296-300`); dot by run state | `.is-active` for the viewed run | Click opens the run. Run menu: Open, Open in new window, Close. Test id `nav-run`, `data-run`. One line, ellipsis. Not drawn in the rail. The per-project Show/Hide toggle (`Sidebar.tsx:382`) is not on the board: keep it. |
| App nav | `nav.og-side-foot` | Usage (`nav-usage`), Schedules (`nav-schedules`), Settings (`app-settings-button`, accessible name "App settings") | active by `view` | `openUsage()`, `openSchedules()`, `setView('appSettings')`. |
| Account row | `.og-account`, `.og-dotm`, `.og-meter.is-sm`, `.og-mono` | Connection label ("Claude · Max"), plan meter 4 px, percent (`accountRowView`, `Sidebar.tsx:215`) | dot by connection state; meter turns warning from 80%, danger at the limit | Opens the account popover (`auth-pill`, `account-popover`): title, `UsageMeter`, "App settings: Connections". Proxy connections show `SpendBar` instead of a plan meter. Not designed beyond the row: keep the popover. |
| Resize handle | | `ResizeHandle` (`Sidebar.tsx:817`), 200 to 420 px, key `orgai.sidebarW` | | Not on the board. Keep it; the default stays 232 px (`lib/panelWidth.ts:4`). |

### Top bar (global pages)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| History group | `.og-hist`, two `.og-btn.is-ghost.is-sm` | chevron-left and chevron-right icons; `aria-label` "Back" and "Forward"; `title` "Back (Alt Left)" and "Forward (Alt Right)" | Forward `disabled` when nothing is ahead; Back `disabled` when nothing is behind (the board shows Back enabled: it is not designed for the empty case, so disable it) | New (section 4). Test ids `nav-back`, `nav-forward` (proposed). |
| Title | `h1` | Page title: Home, Needs you, Chat, Tools helper, Skills helper, Usage, Schedules, Settings | | Space Grotesk 15/24, 600. |
| Right | `.og-spacer` then page items | Global pages draw nothing here ("No buttons"). The save indicator (`SaveIndicator`) stays where today's pages show it: Not designed. |

### Top bar (project pages)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| History group | `.og-hist` | as above | | as above |
| Project name | `h1` | `project.name` (`App.tsx:258`) | | Title tooltip stays. |
| Kind chip | `.og-chip` | "Code project" or "Engagement" | | Test id `project-kind-chip` stays. Today the chip also carries an icon and the client text (`ProjectClient`, `App.tsx:261-266`); the board shows the word only. The client text is the user's own words: keep it in the chip as plain text (Not designed). |
| Folder chip | | `project-folder` (`App.tsx:267-272`) shows the folder when it differs from the name | | Not on the board. Keep it, after the kind chip (Not designed). |
| Tabs | `nav.og-tabs`, `a.og-tab`, `.is-active` | Home, Live, History, Files, [Knowledge], To-dos (count), Team, Settings (`App.tsx:175-190`) | active tab has the underline | `setView(id)`. Knowledge only for engagements (`App.tsx:171`); Home, Files, Team, Settings only for stored projects; To-dos count `todos-tab-count` (`App.tsx:179`). Test ids `tab-home`, `tab-live`, `tab-history`, `tab-outputs`, `tab-knowledge`, `tab-todos`, `tab-team`, `tab-settings` stay. The Team tab's suggestions badge `team-tab-badge` (`App.tsx:183`) is not on the board: keep it. |
| Needs you chip | `.og-chip` with warning border | "Needs you · N" where N = `waitingHere.count + teamHere` (`App.tsx:289`) | drawn only when N > 0, not on Live, not on Team with no waiting (`App.tsx:283`) | Jumps to the first decision (`jumpToDecision`) or the team-files decision. Test id `topbar-needs-you` stays. Rings and pings once when N rises (`useBellCue`). |
| Folder trust pointer, save indicator | | `FolderTrustPointer`, `SaveIndicator` | | Not on the board: keep, right of the Needs you chip (Not designed). |
| Project settings button | | `project-settings-button` (`App.tsx:301-309`) | | Removed (SPEC section 9 item 6, approved with the canvas on 2026-12-11). The Settings tab stays. No e2e script uses the id (grep of `e2e/`). |

## 4. Interactions

| Interaction | Result | Calls | Status |
| --- | --- | --- | --- |
| Click Back, Alt+Left, mouse back button | Go to the previous place | `navBack()` (new) | **New** |
| Click Forward, Alt+Right, mouse forward button | Go to the next place | `navForward()` (new) | **New** |
| Click a sidebar item or a project tab | Go there and record a new place | existing store actions | **Exists** (`Sidebar.tsx`, `App.tsx:273-281`) |
| Ctrl/Cmd+B | Toggle the rail | `toggleSidebar` | **Exists** (`App.tsx:105-117`) |
| Ctrl/Cmd+K | Open the palette | `setPaletteOpen` | **Exists** (`App.tsx:119-137`) |
| Ctrl/Cmd+Shift+N | New Chat | `openNewChat` | **Exists** (`App.tsx:139-150`) |
| Right-click or Menu key on a project row, run row | Context menu | `useContextMenu` (`Sidebar.tsx:235-236`) | **Exists** |
| Click a group + | Open New project on that kind | `openNewProject(kind)` | **Changed** (today no kind, and it opens the form on Home: `useAppStore.ts:692-695`) |
| Drag a project row | Reorder inside its group | `moveProject` (new) | **New** |
| Alt+Up or Alt+Down on a focused project row | Move it one place | `moveProject` | **New** |
| Escape while dragging | Cancel; row returns | | **New** |
| Click the account row | Account popover | `Popover` (`Sidebar.tsx:737-792`) | **Exists** |
| Drag the sidebar edge | Resize | `usePersistedWidth('orgai.sidebarW')` (`App.tsx:85`) | **Exists** |

### Navigation history (whole app)

What the app has today: nothing (section 1). What must be built:

- **A place** is `{ view, projectId, runId or 'draft', settingsPane, assistantId }`: the page, the project, the project tab, the selected run (or the New run draft page) and, on Settings, the pane. Usage filters and scroll positions are not part of a place.
- **A stack with a cursor**, in a pure module (`lib/navHistory.ts`, new, unit tested): `push(place)`, `back()`, `forward()`, `canBack`, `canForward`. Maximum 50 places; pushing drops everything ahead of the cursor; pushing the same place as the current one does nothing.
- **Recording.** One store subscriber compares the current place with the last recorded one after each state change and pushes when it differs. A change made by back or forward itself is marked and not recorded. Streaming run events change `runs`, not the place, so they record nothing (compare the place fields only, as `watchOpenTabs` does for tabs: `useAppStore.ts:928-960`).
- **Going back or forward** calls the existing actions (`selectProject`, `setView`, `openRun`, `setProjectSettingsPane`, `openAssistant`, `openDraft`) with the recording mark set. A place whose project was deleted, or whose run was closed or no longer exists, is skipped and the move continues to the next one; if none is left the button stays disabled.
- **Scope.** One stack per window, in memory. It is not saved across a restart (open question, section 11). Run windows opened with "Open in new window" have their own.
- **Keys.** Alt+Left and Alt+Right on the window, ignored while focus is in an `input`, `textarea`, `select` or content-editable element (on macOS Option+Left moves by word in a field; unverified on a Mac), ignored with `e.repeat`, and ignored while a `dialog[open]` is showing (same rule as the palette, `App.tsx:132`). Add them to `KeyboardShortcutsDialog.tsx` and to the View menu description in `docs/agent-notes/core-runtime.md` if a menu item is added (menu items would need `src/main/appMenu.ts` and its test; not designed, so no menu item is required).
- **Mouse.** A `mouseup` listener for `button === 3` (back) and `button === 4` (forward) with `preventDefault`, on the window. Whether Electron on Windows also delivers `app-command` for the same press and navigates the web history is unverified: test on Windows and Linux and, if it does, handle `browser-backward` and `browser-forward` in `src/main` instead and forward them over an existing window channel.
- **After a move** focus goes to the page `h1` (the same landing as `focusLaterUnlessMoved` in `views/DashboardView.tsx:58-61`), `document.title` updates by its normal rule, and a polite live region says "Back to Usage" or "Forward to Harbor Notes API, History" (new string). Reduced motion: no animation, the new page uses the existing `motion-view` fade.
- **What already restores a place**: per-project open tabs and the viewed chain are saved by `watchOpenTabs` (`useAppStore.ts:928`). Back and forward do not replace that; they only walk visited places in this session.

### Sidebar drag and reorder

- **Groups.** Code projects first, then Engagements, by `projectKindOf(p)` (`@shared/defaults`). Each group has its own order. A row never leaves its group; dropping outside the group's rows returns it to where it was. A drop target line `.og-dropline` (2 px, `--accent-hover`) shows where it lands.
- **Where project order is stored today.** Nowhere: it is `updatedAt` descending from `projects:list` (`src/main/store/projects.ts:839-842`), so saving a project moves it. Dragging needs a stored order.
- **What must be added (renderer only).** A pure module `lib/sidebarOrder.ts` with `orderProjects(items, saved)`, `moveWithin(order, id, toIndex)` and `pruneOrder(order, liveIds)`, and one `localStorage` value `orgai.sidebarOrder` = `{ v: 1, code: string[], engagement: string[] }`, written like `orgai.sidebarClientGroups` (`lib/clientGroups.ts:84`) with try and catch for unavailable storage. Ids in the saved order come first in that order; ids not saved yet (a new project) come first, newest first, as today; saved ids that no longer exist are dropped on the next write. No shared type, IPC or main change. If the owner wants the order shared with other windows or the CLI it needs a main-owned field (`Project` or `AppSettings`), shared types and `projects:save` work: not designed, section 11.
- **Drag mechanics.** Pointer events on the whole row with a 4 px threshold, so a plain click still opens the project. While dragging: the row lifts (scale 1.02, `--surface-2`, `--shadow-pop`), the other rows move by `translateY` in 160 ms (`slide 160 ms`, `../SPEC.md` 14.4), the drop line shows. Dragging itself is not animated (it follows the pointer exactly). The row's sessions move with it because they are children of the row's wrapper. Auto-scroll the sidebar when the pointer is within 24 px of its edge.
- **Keyboard.** The project row stays a native `a` or `button` in the tab order. Alt+Up and Alt+Down move the focused row by one inside its group, keep focus on it, and announce "Moved Quarry Data Pipeline up. Position 2 of 4 in Code projects." in a polite live region (the same pattern as `movedText` in `lib/dashboardLayout.ts`). At the end of the group it announces "Already first" or "Already last". Escape during a pointer drag cancels it and returns the row.
- **Rail.** Under 1180 px or when collapsed, labels are hidden and drag is off; Alt+Up and Alt+Down still work.
- **Client groups.** Today's collapsible client groups (`nav-client-group`, `nav-client-code-label`, `orgai.sidebarClientGroups`) have no place on the board, which shows two flat groups. Owner decision needed (section 11). Until then the build must not lose them silently: the proposal is to keep client sub-headers inside the Engagements group when two or more clients exist, with drag allowed only between rows of one client sub-group.
- **Motion.** `../SPEC.md` 14.4 "On every page": drag slide 160 ms; focus ring, selection and drag are instant. With reduced motion or Appearance › Motion off, rows jump with no slide.

## 5. New functionality

| Item | Needs | Rules that apply |
| --- | --- | --- |
| Back and forward (buttons, keys, mouse) | Renderer only: `lib/navHistory.ts`, a store subscriber, the shared top bar component. Whether mouse buttons need main (`app-command`) is unverified. | Navigation never starts, sends or spends anything. It must not reopen a closed run as live work: it only selects existing runs. Untrusted text (run names, project names) is plain text in the live-region announcement. |
| Two project groups with their own + | Renderer only. The New project dialog takes an initial kind (needs a small store change in `openNewProject`, `useAppStore.ts:692-695`, and `NewProjectForm.tsx`). | none |
| Drag to reorder, Alt+Up/Down, saved order per group | Renderer only (`localStorage`). Main and shared types only if the order must be shared. | Order is a view preference of this window; no cost or permission effect. |
| "Needs you" rename of the Inbox row and top bar title | Renderer strings only; ids and test ids stay. Waits on the owner (SPEC section 9 item 9). | none |
| One shared `.og-top` component | Renderer only. | none |

## 6. Copy

| String | Where | Note |
| --- | --- | --- |
| Back, Forward | `aria-label` | new |
| Back (Alt Left), Forward (Alt Right) | `title` | new; show the Cmd or Option names on macOS (`modKeyLabel`, `lib/platform.ts`), unverified |
| Search or jump to, Ctrl K | jump row | as today |
| Home, Needs you, Chat | Main nav | "Inbox" today (`Sidebar.tsx:546`) |
| Helpers, Tools helper, Skills helper | | as today |
| Code projects, Engagements | group labels | "Projects" today (`Sidebar.tsx:633`) |
| New code project, New engagement | `aria-label` of the + links | "New project or engagement" today |
| Usage, Schedules, Settings | app nav | as today; Settings' accessible name stays "App settings" |
| Code project, Engagement | kind chip | as today (`App.tsx:263`) |
| Home, Live, History, Files, Knowledge, To-dos, Team, Settings | tabs | as today |
| Needs you · N | project top bar chip | as today (`App.tsx:289`) |
| Claude · Max, 61% | account row | sample data; the real label is `connectionLabel` and `accountRowView` |
| No projects yet | empty group line | as today's `sidebar-empty`; proposed for an empty group |
| Moved {name} up. Position {n} of {m} in {group}. | live region | new |
| Back to {page}. Forward to {page}. | live region | new |

## 7. Motion

From `../SPEC.md` 14.4 "On every page", all existing recipes:

| What moves | How | Recipe |
| --- | --- | --- |
| Going to another page or tab | New body fades in with a 4 px rise; nothing leaves first | `motion-view` (`App.tsx:206-215`, `:226`) |
| Tab underline | slides to the chosen tab | `slide 260 ms` |
| Hover and press | colours 50 ms; buttons press to 98% | `press`, `motion-lift` |
| "Needs you" count and top bar chip | ping once when the count rises, never when it falls | `motion-ping`, `motion-ring` (`useBellCue`) |
| Working and waiting marks | pulse and breathe at one shared rate | `motion-pulse`, `motion-breathe` |
| Sidebar collapse | column narrows, labels fade | `width 260 ms` (`data-sidebar-motion`) |
| Drag a project | row follows the pointer; neighbours slide | `slide 160 ms` |
| Focus ring, selection, drag, resize | instant | none |

The `og-drag-move`, `og-drag-shift` and `og-drag-line` keyframes in the css exist only to play the demo loop on the `SidebarDrag` board; do not ship them. Reduced motion and Pause motion stop every cue.

## 8. Accessibility

- The reference markup carries: `aside[aria-label=Sidebar]`, one `nav` per group with its `aria-label` (Main, Helpers, Code projects, Engagements, App), `aria-label` on the icon-only + links and the count ("3 to answer"), `role=group aria-label=History` on the back and forward pair, `nav.og-tabs[aria-label=Sections]`, `aria-hidden` on the grip, drop line and icons.
- Keep today's skip links "Skip to content" and "Skip to sidebar", the first four Tab stops asserted in `e2e/layout.mjs:484-500` (two skip links, the sidebar toggle, Search or jump to) and `aria-current="page"` on the active row. Back and forward come in the main region, after the sidebar.
- A rail row keeps its accessible name including the decision count and "engagement" (`Sidebar.tsx:312-316`).
- Drag: rows are not draggable-only; Alt+Up and Alt+Down are the keyboard way and are announced (section 4). The grip is decorative.
- Disabled Back and Forward use the `disabled` attribute and `--text-disabled`.
- A decision card never takes focus from a text field; a move by back or forward must not steal focus from a field the user is typing in either (it only runs from a key or click, and the keys are ignored inside fields).

## 9. Tests

| Script | What it drives | Needs updating |
| --- | --- | --- |
| `e2e/layout.mjs` | sidebar 232 or 56 px (`:366`), top bar 48 px (`:364`), footer under 80 px (`:367`), Tab order and `nav-home`, `nav-inbox` (`:484-513`), palette (`:521-571`), Ctrl/Cmd+B (`:589-598`), top bar items fit (`:391-405`: `h1`, `.kind-chip`, `.project-folder`, `.topbar-tabs`, `.topbar-needs`, `.save-indicator`, `.topbar-settings`), `.sidebar` selectors | Rewrite class selectors to `.og-side`, `.og-top`, `.og-chip`, `.og-tabs`; drop `.topbar-settings`; text "Inbox" becomes "Needs you" (`:507`, `:512`); add back and forward to the item-fit list. |
| `e2e/engagement.mjs:241-265` | `nav-client-group`, `nav-client-code-label`, collapse state surviving reload | Rewrite after the owner decides client groups (section 11). |
| `e2e/runs.mjs`, `e2e/context-menus.mjs`, `e2e/org-change.mjs`, `e2e/team.mjs` | `nav-project`, `nav-run`, project and run menus, `topbar-needs-you` | Class names only; ids stay. |
| `e2e/assistants.mjs`, `e2e/dashboard.mjs`, `e2e/motion.mjs`, `e2e/menu.mjs`, `e2e/home-checks.mjs` | `nav-assistant`, `nav-home`, `nav-inbox`, `needs-you-row`, `tab-*`, `auth-pill` | Class names and the "Inbox" text only. |
| Unit tests | `lib/clientGroups.test.ts`, `lib/useSidebarCollapsed.test.ts`, `lib/panelWidth.test.ts`, `lib/useBellCue.test.ts`, `lib/appNavigate.test.ts` | `clientGroups.test.ts` changes with the grouping rule. |
| New | `lib/navHistory.test.ts` (stack, cap, skip deleted places), `lib/sidebarOrder.test.ts` (order, move, prune, junk storage), a new `e2e/nav-history.mjs` (Back and Forward buttons, Alt+Left and Alt+Right, disabled states, no history entry from streaming events) and `e2e/sidebar-order.mjs` (drag, Alt+Up and Alt+Down, Escape, order kept after reload, row stays in its group) |

## 10. Done when

- [ ] At 1440 px and 760 px, dark and light, the sidebar and top bars match the screenshots; 1180 px shows the 56 px rail without sessions.
- [ ] Every element in section 3 is present; the items marked "not on the board" are still reachable.
- [ ] Back and forward work from every page and tab, by button, Alt+Left, Alt+Right and the mouse buttons; Forward is disabled at the end; a deleted project or closed run is skipped.
- [ ] Two groups with their own + ; drag and Alt+Up/Down reorder inside a group only; order survives a reload; sessions move with their project; Escape cancels.
- [ ] The Project settings button, the "Projects" heading, the client groups (or the owner's decision for them) and all old `.sidebar` and `.topbar` classes are gone.
- [ ] Tests in section 9 updated and passing; `npm run typecheck` clean.

## 11. Not designed or not verified

Not designed: keep today's behaviour.

- The empty state of a group (proposed: heading and + stay, one muted "No projects yet" line).
- The collapse button, the resize handle, the update notice, the dev and mock badges, the "Needs you" popover, the folder chip, the folder-trust pointer, the save indicator and the Team badge in the top bar.
- Which side of the top bar the save indicator sits on, and the top bar on pages that today have no `.topbar` (Inbox, Chat and helpers: not checked).
- What Home's and other pages' sticky behaviour does when the top bar is two lines (tabs wrapping under 760 px).

Open questions for the owner:

1. Client groups in the Engagements group (section 4). The board shows none; `e2e/engagement.mjs` tests them.
2. Where a newly created project lands in its group (proposed: first).
3. Should back and forward survive a restart (proposed: no).
4. Should the order be shared (main-owned) or per window (proposed: per window).
5. The board's Back is enabled on the first page; this spec disables it when there is nothing behind.
6. macOS keys: Alt+Left is the design; Cmd+[ and Cmd+] are the Mac habit.

Not verified: that Electron delivers mouse back and forward as `mouseup` buttons 3 and 4 in a sandboxed window and does not also navigate; Option+Left behaviour in text fields on macOS; the exact `useContextMenu` interplay with a pointer drag (a right-click must not start a drag); the `.og-grip` position inside the rail. Line numbers cite commit `7d48c13e`.
