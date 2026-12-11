# Knowledge (`Knowledge`, `KnowledgeGraph`)

> What the team knows about an engagement: items (people, organisations, decisions, risks, notes) as a list or a graph, with the selected item in full on the right.

| | |
| --- | --- |
| Screens | List: `../screens/Knowledge.dark.jpg`, `../screens/Knowledge.light.jpg`, state `../screens/Knowledge.list-org.dark.jpg`. Graph: `../screens/KnowledgeGraph.dark.jpg`, `../screens/KnowledgeGraph.light.jpg`, state `../screens/KnowledgeGraph.graph-org.dark.jpg` |
| Reference markup | `../reference/Knowledge.html`, `../reference/Knowledge.list-org.html`, `../reference/KnowledgeGraph.html`, `../reference/KnowledgeGraph.graph-org.html` |
| Generator | `../source/p-know.mjs` (one body and one script for both boards; `knowScript('list' or 'graph')`), `../source/p-pages.mjs:260-261` |
| Replaces | `src/renderer/src/views/KnowledgeView.tsx` (layout and toolbar), `components/knowledge/KnowledgeFilters.tsx`, `KnowledgeList.tsx`, `KnowledgeRow.tsx`, `KnowledgeChip.tsx`, `NeuralLegend.tsx`, `NeuralCard.tsx` (restyled), `styles/knowledge.css`, `styles/knowledge-neural.css` (chrome only); reframes `KnowledgeDetail.tsx` |
| Build stream | P9 Knowledge, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![Knowledge, list, dark](../screens/Knowledge.dark.jpg)

The two boards are one page with two views, switched by the List / Graph control. The Knowledge tab exists only in an Engagement project (SPEC section 2 tabs; `../source/site.mjs:88`). Part A is the list view; part B is the graph view. Details, the context row and everything else shared are described once and apply to both.

## 1. What it replaces

This page replaces the Knowledge tab as it is today. Do not keep the old layout beside it.

Today (`views/KnowledgeView.tsx`): a toolbar with a List / Graph switch, a live "recording" indicator, "Add a note" and "Add an item" buttons (`KnowledgeView.tsx:597-658`); a filter column (List) or band (Graph) from `KnowledgeFilters` (`KnowledgeView.tsx:659-671`); a main area with the kind-grouped `KnowledgeList` or the `KnowledgeNeural` canvas (`KnowledgeView.tsx:672-793`); a resizable, foldable `SidePanel` with `KnowledgeDetail` (`KnowledgeView.tsx:794-828`); `NoteDialog` and a confirm dialog.

Removed:

- The `SidePanel` wrapper, its rail and `autoCollapseBelow={1100}` (`KnowledgeView.tsx:794`): the details are a card in the page grid.
- The `.knowledge-toolbar` strip (SPEC section 8 headers list) and the filter column and band layouts (`data-layout="column|band"`): filters move into the context row (list) and the card's chip bar (graph).
- Kind group headings in the list (`knowledge-group`, `knowledge-group-title`, `KnowledgeList.tsx:262-270`): the board list is flat.
- `KnowledgeChip` (`components/knowledge/KnowledgeChip.tsx`), replaced by `Chip` (SPEC section 7).
- The Legend popover (`NeuralLegend`, id `knowledge-neural-legend`) as a popover: the board draws a fixed key at the bottom left of the graph ("Recorded", "Inferred by the team"). The kind legend is the kind chips on top of the graph.

Kept as it is:

- Store and IPC: `knowledgeFocus` / `openKnowledgeItem` (`store/useAppStore.ts:309-311`); `window.orgai.knowledge.{get, saveNode, removeNode, saveEdge, removeEdge, inferredLinks, dismissLink}` and `window.orgai.engagement.{listNotes, getNote, saveNote, removeNote}` (`KnowledgeView.tsx:153, 185, 203, 439-450, 520, 533`); `window.orgai.onEngagementChanged` refreshes (`KnowledgeView.tsx:467`).
- View and filter preferences in localStorage per project: `orgai.knowledgeView.`, `orgai.knowledgeRetired.`, `orgai.knowledgeInferred.`, `orgai.knowledgeLimit.`, `orgai.knowledgeLayout.<pid>` (`lib/knowledgePrefs.ts:2-8`).
- All pure logic in `src/shared/view/knowledge.ts` (items, filter, search rank, order, provenance, history lines, related rows, kind colour and mark) and `lib/knowledgeNeural.ts`, `lib/knowledgeLimit.ts`, `lib/knowledgeList.ts`, `lib/knowledgePossible.ts`, `lib/knowledgeRecording.ts`.
- The order rule: creation time, then name, then id; never by update time, so an agent write does not reshuffle the list (`shared/view/knowledge.ts:201-204`).
- The graph engine: `components/knowledge/KnowledgeNeural.tsx`, `neuralEngine.ts`, `neuralColors.ts` (see part B).
- Keyboard: one Tab stop in the graph (`ul[role=listbox][aria-label="Knowledge graph"]`) with arrows, Ctrl/Cmd+arrows, Home / End, type-ahead, Enter, Esc, + / - / 0 (`docs/design/knowledge-graph-2.md` 1.8); Esc on the details heading returns to the row or node (`KnowledgeDetail.tsx:92-97`); skip links `knowledge-skip-list`, `knowledge-skip-detail` (`KnowledgeNeural.tsx:703-706`).
- Everything the detail pane edits today (section 3, "Not designed: keep").

## 2. Layout

Page frame as SPEC section 2. Both views share the context row.

| Region | Class | Spec |
| --- | --- | --- |
| Context row | `.og-ctx` | Left: `.og-sum` "62 items · 70 links · 5 added this week" (bold item count). Then a List / Graph segmented control (`role="group" aria-label="View"`), a search ("Search what the team knows"), the origin chips "Everyone" (accent when selected), "You", "Team". Right: "Add a note" (primary). |
| Page body | `.og-live.is-know` + `is-list` or `is-graph` (`orgai.css:786-788`) | List: `320px minmax(0, 1fr)` (list card, details card). Graph: `minmax(0, 1fr) 400px` (graph card, details card). The other view's card is hidden. Height fills the window; each card scrolls by itself. |
| Items card (List) | `.og-card.og-dock.og-klist` | Title row "Items", count badge, a Kind select ("All kinds", "People · 8" style options). Body `.og-dock-scroll > .og-list`. |
| Graph card (Graph) | `.og-card.og-dock.og-kgraph` | A bar (`.og-pv-bar`) with one chip per kind (colour mark, name, count), and on the right the switch "Inferred links". Below it the stage `.og-gwrap` (min height 440 px, dotted background) with the edges layer, nodes, the key at the bottom left, the zoom group at the top right. |
| Details card | `.og-card.og-dock.og-kdetail` | Header row: kind mark, kind label, then "Edit" and "Retire" (ghost). Body scrolls: title, full text, four facts, "Linked to", "History". |

Breakpoints: at 1100 px or less both views are one column (`orgai.css:812`): the list is capped at 300 px high and the graph stage has a 380 px minimum; the details drop below. At 760 px controls grow to 44 px. At 700 px or less edge labels are hidden and node labels show only on the selected node (`orgai.css:813, 883`).

![Knowledge, graph, dark](../screens/KnowledgeGraph.dark.jpg)

## 3. Elements

### Shared: context row

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Status sentence | `.og-sum` | "N items · M links · K added this week". Items: nodes plus notes. Links: recorded relations. "Added this week": items with `createdAt` in the last 7 days. Today the line is `countLine` ("N of M items") and the Knowledge settings line `knowledgeSummaryLine` (`shared/view/knowledge.ts:256, 379`). | Filtered: shows the count of items kept. | Polite announcement on change (`knowledge-status`). Id `knowledge-count`. |
| View switch | `.og-seg` | "List", "Graph". Id `knowledge-view-switch`. | Selected by colour, not weight. | Kept per project. The new view fades in (`motion-view`). |
| Search | `.og-search` | Placeholder "Search what the team knows". Today: "Name, fact or note" (`KnowledgeFilters.tsx:188`). Ids `knowledge-search`, `knowledge-search-clear`. | Empty, typing. | Debounced; ranking by `searchRank`. |
| Origin chips | `.og-chip`, accent when selected | "Everyone", "You", "Team". Exactly the existing exclusive control (`KnowledgeFilters.tsx:112-127`, ids `knowledge-origin`, `data-origin`). Counts shown today beside each label; the board omits them. | One selected. | Sets `filter.origins`. |
| Add a note | `.og-btn.is-primary` | "Add a note". Id `knowledge-add-note`. | Disabled at `ENGAGEMENT_NOTES_MAX` with the cap text beside it. | Opens `NoteDialog`. |
| Add an item | not on the board | "Add an item" (`knowledge-add-item`): creates a node in the details card (`CreateForm`, `knowledge-create`, `knowledge-name-input`, kind, summary). | Disabled at `KNOWLEDGE_NODES_MAX`. | Not designed: keep. Place it as a secondary button before "Add a note" (SPEC: at most one primary). |
| Show retired, Inferred links | not on the board for List | Switches "Show retired" (`knowledge-show-retired`) and "Inferred links" (`knowledge-inferred-links`). | Default off; saved per project. | Not designed for List: keep. Place "Show retired" in a "More filters" popover on the context row (the pattern exists, `knowledge-filters-more`). The graph card bar carries "Inferred links". |
| Show new | not on the board | "Show new" link when new items are hidden by a filter (`knowledge-show-new`, `KnowledgeFilters.tsx:278`). | Visible while some are hidden. | Not designed: keep, as a link after the sentence. |
| Recording indicator | not on the board | A breathing dot and text while the team is recording (`knowledge-live`, `lib/knowledgeRecording.ts`). | Only while recording. | Not designed: keep in the context row after the sentence. Uses the waiting / working mark rules of SPEC 14.2. |
| Write notice | not on the board | A notice with Undo after Retire (`knowledge-notice`, `knowledge-notice-undo`, `WriteNotice`, `KnowledgeView.tsx:82-125`). | 8 s (`NOTICE_MS`). | Not designed: keep, above the cards. |

### Part A: List view

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Card title | `.og-card-h` | "Items", count badge (all items), Kind select (`knowledge-kind`; "All kinds" = `knowledge-kind-all`). Options carry counts from `kindCounts`. | Closed, open. | Sets `filter.kinds`. Replaces the kind chip row in List. |
| Item row | `button.og-row` (`is-selected`) | Kind dot (`.og-kdot.kk-<kind>`), name (`.og-row-title`, one line), meta "Kind · recorded by · N links" (`.og-row-meta`), age on the right (`.og-mono .og-muted`: "1m", "1h", "3d", "12d"). Today: name, an excerpt line, provenance (`knowledge-row-name`, `knowledge-row-prov`; `KnowledgeRow.tsx:42-66`). | Selected, hover, focus, retired (quiet), new (arrives with `motion-enter`). | Click selects and opens details. Enter moves focus to the details heading. One `role=listbox` across all rows, windowed (`windowRange`, `KnowledgeList.tsx:25`). Id `knowledge-row`. |
| Row menu | context menu | "Open", "Edit" (notes only), "Retire" / "Restore" (`KnowledgeList.tsx:158-160`, ids `knowledge-row-open`, `knowledge-row-edit-note`, `knowledge-row-retire`, `knowledge-row-more`). | | Not designed: keep. |
| Empty and filter states | `.og-empty` | "Nothing recorded yet" / "Add a note, or run the team to record people, systems, decisions and risks." (`knowledge-empty`); "The team has not recorded anything yet" / "Notes are read at the start of every run." (`knowledge-empty-runs`); "Only retired items." / "Show retired to see them." (`knowledge-empty-retired`); "No items match <query>." or "No items match these filters." with "Clear search" (`knowledge-empty-filter`, `knowledge-clear-filters`). | | Keep copy; one muted line, no icon. |

### Details card (both views)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Header | `.og-card-h` | `.og-kdot.kk-<kind>`, kind label (`.og-label`, e.g. "Organisation"; today `kindLabel`, plus "Agent" and "Retired" badges, `KnowledgeDetail.tsx:154-160`), then "Edit" (`is-sm`) and "Retire" (`is-ghost is-sm`). A retired item shows "Restore". | Item, create form, empty ("Select an item.", `knowledge-detail-empty`). | See "Edit" below. Ids `knowledge-retire`, `knowledge-restore`. |
| Title and text | `.og-read-sub` (22/30), `.og-p` 14/22 | Name (`knowledge-detail-name`, `h2`, focus target) and the summary text. For a note: title and excerpt. Today the summary is a separate "Summary" field (`KnowledgeDetail.tsx:209-215`). | | The board shows the full text; the summary field is it. |
| Facts | `.og-facts` (4 columns, auto-fit 150 px) | "Recorded by" (role or "You"), "From" (the run name or "Added by hand"), "Added" ("12d ago"), "Used in" ("3 runs"). Recorded by, From and Added come from `itemSource` and `provenanceLine` (`shared/view/knowledge.ts:278`). "Used in" has no source in the code (section 5). | | Read only. |
| Linked to | `.og-sect-h` + `.og-count`, `.og-list.is-flush` | One `.og-row` per link: kind dot, the other item's name, "relation · Kind" (the relation reads from this item's side, e.g. "signed for by · Person"), and a chip "Recorded" or "Inferred". "Show in graph" ghost button at the right of the heading. Recorded rows: today's `KnowledgeRelated` (`relatedRows`). Inferred rows: today's `KnowledgePossible` (`knowledge.inferredLinks`). | Click opens the other item (motion-view). | See below for what the rows must keep. |
| History | `.og-sect-h`, `.og-list.is-flush` | Rows from `historyLines`: "Recorded by Analyst in R3 Summarise the kickoff, 4 Nov 2026 11:46", "Edited by you, …", "Retired by …". The board draws one row ("Recorded by {by}", source, age). The run name is a button (`knowledge-history-run`). | | Ids `knowledge-history`, `knowledge-history-line`. |

What "Linked to" rows must keep (nothing lost):

- Recorded rows: remove a relation (after a confirm) and the inline "Add a relation" form (item search, relation text with suggestions) (`KnowledgeRelated.tsx:25, 158, 222`, ids `knowledge-related`, `knowledge-relation`, `knowledge-relation-link`, `knowledge-relation-text`). Not designed: keep, as an overflow menu on the row and an "Add a relation" ghost button in the section header next to "Show in graph".
- Inferred rows: the "why", an editable relation word, "Confirm" (makes an ordinary recorded relation) and "Dismiss" (`KnowledgePossible.tsx:126-211`, ids `knowledge-possible`, `knowledge-possible-row`, `knowledge-possible-why`, `knowledge-possible-word`, `knowledge-possible-confirm`, `knowledge-possible-dismiss`). The board's chip "Inferred" alone is not enough: opening the row (or an expander on the row) shows why, the word, Confirm and Dismiss. Not designed: keep. The "no inferred links yet", partial and failed states (`inferredPartialNote`, `knowledge-possible-error`, Retry) keep their copy.
- The Related count today excludes retired links unless "Show retired" is on.

What the details card must keep that the board does not show (Not designed: keep, place in the nearest group):

- Inline editing of name, kind (with the kinds in use), aliases and summary through `InlineField` (`KnowledgeDetail.tsx:205-216`; ids `knowledge-name-input`, `knowledge-kind-input`, `knowledge-aliases-input`). The board's "Edit" button: see section 4.
- Facts the user or an agent wrote on the node (`KnowledgeFacts.tsx`: "Facts" with count, always-editable inputs, retire and remove, "Add a fact"; ids `knowledge-fact`, `knowledge-fact-add`, `knowledge-fact-input`, `knowledge-fact-more`, `knowledge-fact-retire`). Put it as a "Facts" section between the four facts and "Linked to". Name clash: the board's "four facts" strip is provenance, the node's Facts are text lines; keep the section title "Facts" for the second and use no title for the strip.
- Notes linked to a node (`KnowledgeNotesLinks.tsx`: "Notes" with count, link and unlink a note, "Link a note").
- Delete: "Delete…" ghost danger button (`knowledge-delete`, confirm, `KnowledgeDetail.tsx:121-135`). Permanent: it confirms what is deleted and that it cannot be undone. Place it at the foot of the details body, with Retire stays in the header.
- Notes (type note): title, excerpt, "N characters", "Edit note" (`knowledge-note-edit`).

### Part B: Graph view

![Graph state](../screens/KnowledgeGraph.graph-org.dark.jpg)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Kind chips | `.og-chip` with `.og-kdot` | One per kind: People, Organisations, Decisions, Risks, Notes with counts. Today: `KnowledgeChip` buttons with `aria-pressed` (`knowledge-kind`, `knowledge-kind-all`). | Pressed filters the graph (others dim). | Space or Enter toggles. Today's code leaves Notes out of the band (notes are not drawn, section 11). |
| Inferred links switch | `.og-switch` | "Inferred links" (`aria-label="Show inferred links"`, id `knowledge-inferred-links`). | Off by default today (`KnowledgeView.tsx:208`); the board shows it on. Saved per project. | Draws inferred links dashed. |
| Stage | `.og-gwrap` | The graph (see below). Dotted background. | Loading "Looking…"; arranging "Arranging the graph…" (`knowledge-neural-arranging`); only notes "Only notes so far" with "Show as list" (`knowledge-neural-only-notes`); all filtered out (`knowledge-neural-none`, "Clear search"). | |
| Node | `.og-gdot.kk-<kind>` (round) | A disc coloured by kind, sized by link count (board: 15 + 1.2 per link, at most 30 px, hubs; others 10 px). Gradient fill, 1 px rim, soft ring. | Selected: ring (`is-selected`: surface gap, accent ring, glow). Near: its neighbours. Dim: all others (`is-dim`, opacity 0.32). Hover or focus: ring grows and the card shows. | Click selects and opens full details in the card on the right. |
| Label | `.og-glab` | Item name under the node, only on well-connected nodes (`is-hub`) and the selected node (primary colour). | | Hidden at 700 px or less except on the selected node. |
| Edge | `<line>` in `.og-gedges` | 1 px line, `--border-strong`. Recorded solid, inferred dashed (`5 5`). With a selection: lines of the selected node are accent 2 px (`is-on`), the rest fade (`is-dim`). | | |
| Edge label | `.og-glabel` | The relation word ("signs for", "partner in") as a small pill at the midpoint, only between hub nodes and only on the selected node's links. | | Hidden at 700 px or less. |
| Hover card | `.og-gtip` | 236 px card above the node: first line "Kind · N links · recorded by"; the item name (bold); the summary; "Click to open". It flips below for nodes near the top edge and aligns left or right near the sides (`is-low`, `is-l`, `is-r`). | Shown on hover and on keyboard focus. | `pointer-events: none`. `motion-pop`. |
| Key | `.og-gkey` | A line "Recorded" and a dashed line "Inferred by the team", bottom left. | | Replaces the Legend popover. |
| Zoom group | `.og-zoom` | `−`, "100%", `+`, "Fit" at the top right of the stage. Today: three icon buttons "Zoom out", "Zoom in", "Fit to view" (`knowledge-neural-zoom-out`, `-zoom-in`, `-fit`, `KnowledgeNeural.tsx:775-777`) and a size line. | | Direct, no transition. Keys + - 0 kept. |
| Limit note | `.neural-limit` | Not on the board: "Showing the 60 most connected" with "Show all" or "Show the 60 most connected" (`knowledge-limit`, `knowledge-limit-note`, `knowledge-limit-action`). | Only above 75 items (`lib/knowledgeLimit.ts:11-13`). | Not designed: keep, as a note at the top left of the stage. |
| Skip links | clipped until focused | "Show as list", "Skip to detail". | | Keep (`knowledge-skip-list`, `knowledge-skip-detail`). |

#### Which library or code draws the graph today, and what changes

Today the graph is custom code with no graph library. `components/knowledge/KnowledgeNeural.tsx` mounts two stacked `<canvas>` elements (field, and pulses) and drives them from `components/knowledge/neuralEngine.ts` (a requestAnimationFrame loop over typed arrays). Layout is a seeded force simulation in pure `lib/knowledgeNeural.ts` (no dependency): repulsion -220 with Barnes-Hut above 200 nodes, link length 70 plus radii, collision, gravity, 300 ticks maximum, positions saved per project in localStorage. Colours come from `neuralColors.ts`, which reads the theme tokens through a probe element. It does not use React Flow, dagre or any canvas setting (`docs/design/knowledge-graph-2.md` 1.1, which also lists the removed React Flow files). Accessibility is a transparent DOM `listbox` of options laid over the canvas (`KnowledgeNeural.tsx:713`). The detail pane is shared with the list.

What changes (SPEC 13.2: "The drawing's layout is hand-placed; the build keeps the app's own graph layout and applies these marks"):

- Keep: the engine, the force layout and its stored positions, the DOM option layer, keyboard, hit testing, level of detail, the limit.
- Apply the marks: round nodes coloured by kind with the chart palette (people s2, organisations s1, decisions s5, risks s4, notes s3), sized by link count; recorded solid and inferred dashed edges; the selected node ringed, its links accent and the rest faded; names only on well-connected nodes; relation pills on the selected node's links; one hover card. The board draws these with DOM buttons and SVG lines (`.og-gdot`, `.og-gedges`) because it is a static mock; the build draws them on the canvas in `neuralEngine.ts` and reads the colours through `neuralColors.ts` from the chart tokens. This is a style change inside the engine, not a new engine.
- Replace the neural look (glowing additive nodes in dark, inked discs in light, halos, `--neural-*` tokens) with the discs above. Section 11 lists what to do with the ambient motion.
- Replace the Legend popover with the fixed key and the kind chips; move the zoom group to the top right.
- Hover card: keep today's content (name, kind, excerpt, "Comes up N times: …", top relations; `NeuralCard.tsx`) which is richer than the board's three lines, and restyle it to `.og-gtip`. The board's "Click to open" line is added.

#### How the graph behaves when it is dense

The board draws 62 items on purpose to show it. Today's behaviour, which stays:

| Count of drawn nodes | Behaviour |
| --- | --- |
| Over 75 items | The view opens on the 60 most connected (`CONNECTED_LIMIT`, `CONNECTED_LIMIT_ABOVE`). A note says so and "Show all" draws everything; the choice is saved per project. The list, search, filters and details always keep every item. An item opened from elsewhere is drawn even beyond the limit. While a search or filter is active the limit is not applied. |
| Up to 300 | Full tier: halos, curved edges, drift, up to 12 ambient pulses, 30 fps. Every node has a DOM option. |
| 301 to 800 | Medium tier: halos on at most 100, straight edges, drift on at most 100, 8 ambient pulses. DOM options only for the focused, selected and active nodes, their neighbours and the 50 largest. |
| Over 800 | Low tier: halos on at most 24, no drift, 4 pulses, 20 fps. |
| Fit | Up to 300 nodes fit shows all; above that it fits the dense core (the middle 95%) so a few far outliers do not shrink the rest. Zoom 0.15 to 3. |
| Labels | A name budget (`pickLabels`): hovered and selected first, then search and filter matches and active neighbours, then the largest by link count; a name is skipped when it would hit another name or a larger node. The board's rule (only well-connected nodes carry a label) is the same idea. |
| Size | Radius grows with link count on a log scale, 6 to 34 world px, with a 3 px floor on screen. Few links, small node. |
| Hover | A 60 ms delay before the card; the current node holds until the pointer is well away; the card is hidden on pan or wheel. Hit radius at least 8 px. |
| Select | The selected node's links are accent, other nodes dim to 0.32. Nothing re-lays or refits; a node under the new details panel edge pans into view by the least needed. |

Sources: `lib/knowledgeNeural.ts:283-292, 296`, `lib/knowledgeLimit.ts:11-13`, `KnowledgeNeural.tsx:85-86`, `docs/design/knowledge-graph-2.md` 1.3 to 1.5, 4. These were read from code and the design doc; no run or measurement was made for this spec.

## 4. Interactions

| Interaction | Result | Status |
| --- | --- | --- |
| Open the tab | Loads the graph and notes (`reload`); View from the saved preference (default List); nothing selected, details show "Select an item." | Exists (`KnowledgeView.tsx:153, 221`). |
| Click a row or node | Selects the item; details fade in (`motion-view`, keyed by item id; `KnowledgeDetail.tsx:101-108`). A node click does not move focus off the node; Enter (or double click) moves it to the details heading. | Exists; motion is the same. |
| Click a "Linked to" row | Opens that item in the details (`onSelect`/`openItem`); in Graph the node is selected and panned into view over 300 ms. | Exists (`KnowledgeView.tsx:802`). |
| Show in graph | Switches to Graph and selects the current item. | New, renderer only (`changeView('graph')` and `selectItem`). |
| List / Graph | Switches the view; kept per project. | Exists (`KnowledgeView.tsx:639-648`). |
| Search, origin chips, Kind select / chips, Show retired, Inferred links | Update the filter. List: matches ranked. Graph: non-matching nodes dim in place, they are not removed; "No items match …" appears if none. | Exists; controls restyled. |
| Hover a node, or focus it | Hover card after 60 ms; hidden 120 ms after leaving; Esc hides it first. | Exists (`docs/design/knowledge-graph-2.md` 1.5). |
| Click empty stage | Clears the selection; details show "Select an item.". | Exists. |
| Pan, wheel zoom, + / - / 0, Fit | Direct. Positions are kept. | Exists. |
| Edit (header) | The board shows an "Edit" button on every item. Today fields edit in place (`InlineField`), and a note's "Edit note" opens `NoteDialog`. Build: for a note, "Edit" opens `NoteDialog` (as "Edit note" does); for a node, "Edit" makes name, kind, aliases and summary editable at once and keeps the single-field in-place edit when a field is clicked. Agent items stay read-only until a field is activated. | Changed. The node behaviour of "Edit" is open (section 11). |
| Retire / Restore | Retires with the Undo notice; restore reverses. | Exists (`KnowledgeView.tsx:789`, `knowledge-notice-undo`). |
| Add a note, Add an item | Opens `NoteDialog`, or the create form in the details card. Saved item is selected and announced ("Note saved.", "Saved {name}."). | Exists (`KnowledgeView.tsx:597-634, 832-852`). |
| Confirm / Dismiss an inferred link | Confirm makes a recorded relation; Dismiss hides it (`knowledge.dismissLink`). | Exists (`KnowledgePossible.tsx:91-120`). |
| Add or remove a relation, a fact, a linked note | As today. | Exists. |
| Delete | Confirm dialog, then `knowledge.removeNode` / `engagement.removeNote`. | Exists. |
| Open a run from History | Opens the run (`focusRun`). | Exists (`KnowledgeView.tsx:803`). |
| Deep link | `openKnowledgeItem` selects an item and opens the tab (`resolveFocus`). | Exists. |
| Live recording | A new item's row rises in (`motion-enter`); in Graph a new node scales in over 400 ms and fires; `knowledge.recalled` for this project makes recalled nodes fire (newest 12, one burst per 2 s per run). | Exists (`KnowledgeView.tsx:430-` and the engine); visual style may change. |
| Back / Forward | Frame-level. | Not designed for this page. |

## 5. New functionality

Renderer only, unless noted.

| Item | What the user gets | Needs |
| --- | --- | --- |
| Status sentence "N items · M links · K added this week" | One line of facts. Items, links and the weekly count come from the loaded graph and notes. | Renderer only. |
| Flat list with the age on the right | A list in the same order as today, with the age ("1m", "3d") at the right. | Renderer only (`formatAge`-style helper). |
| "Show in graph" | A shortcut from an item's details to the graph with it selected. | Renderer only. |
| Chart-palette node colours | Nodes and kind dots use the chart series (`--chart-s1` to `--chart-s5`). Today colours come from `ROLE_COLORS` through `kindColor` (`shared/view/knowledge.ts:145`). | Renderer; `kindColor` is shared code used by Settings and run tabs too, so keep it and add a renderer mapping. See section 11. |
| "Used in N runs" fact | Where an item was used. | Needs a data source. There is no per-item use count on `KnowledgeNode` (`src/shared/types.ts:6243`). Main records recalls (`knowledge.recalled` events and the Usage panel's recall counts, `knowledge-run.mjs`) but no per-item total is exposed. A true figure needs shared types and main work; until then show the run of origin or omit the fact. Never show a made-up figure; an unknown count is blank, not "0 runs". |
| Edit button | See section 4. | Renderer only. |

No spending path, no desktop-only IPC and no new channel. CLAUDE.md rules that apply: names, kinds, summaries, facts, relations and evidence are untrusted text (user or agent written): React text or canvas `fillText` only, no HTML, no selector, RegExp or style built from them, control and bidi characters stripped through `lib/hiddenChars.ts` (`docs/design/knowledge-graph-2.md` 1.7). `data-id` and `data-kind` are written only after the id and key checks. Agents write only through the existing validated tools; the renderer never trusts a node's text as markup. A change that raises spend does not apply.

## 6. Copy

From the board (`../source/p-know.mjs`); sample items (Birch Street Clinic, Dr Mara Quinn and the rest) are invented.

| Where | String | Code |
| --- | --- | --- |
| Context sentence | "62 items · 70 links · 5 added this week" | New (today "N of M items"). |
| View | "List", "Graph" | Same. |
| Search | "Search what the team knows" | Today "Name, fact or note". The board's wins as new copy. |
| Origin chips | "Everyone", "You", "Team" | Same (`KnowledgeFilters.tsx:122-124`). |
| Primary button | "Add a note" | Same. "Add an item" stays (not on the board). |
| List card | "Items", select "All kinds", options "People · 8" | New. |
| Details header | "Edit", "Retire" (and "Restore") | Today "Edit note", "Retire", "Restore", "Delete…". |
| Details | "Recorded by", "From", "Added", "Used in", "Linked to", "Show in graph", "History", "N ago", "N runs" | Today "Related" and "Possible connections" are the two sections the board merges into "Linked to". Today's History lines are the long form. |
| Link chips | "Recorded", "Inferred" | New words (today: "Related", "Possible connections"). |
| Graph bar | "People", "Organisations", "Decisions", "Risks", "Notes", "Inferred links" | Today's kind names come from `kindGroupLabel`. |
| Graph key | "Recorded", "Inferred by the team" | New. |
| Hover card | "Click to open" | New line. |
| Zoom | "−", "100%", "+", "Fit" | Today "Zoom out", "Zoom in", "Fit to view" labels. |
| Empty and errors | "Nothing recorded yet", "Only notes so far", "No items match …", "Looking…", "Arranging the graph…", "Select an item." | Same as today (section 3). |

Kind labels: where a board label differs from the code's, the code's wins. The board uses "Organisation"; the code's key is `organisation` and its label comes from `kindLabel` (same word).

## 7. Motion

From SPEC 14.4 "Knowledge":

| What moves | How | Recipe |
| --- | --- | --- |
| Pick an item | The details fade in. | `motion-view` keyed by item id (`orgai.css:1006`, `.mv0/.mv1`). |
| List or Graph | The new view fades in. | `motion-view` |
| Graph: select a node | Its links recolour and the rest dims. | `opacity 160 ms` (`transition: stroke/opacity var(--dur-base)`, `orgai.css:798`). |
| Graph: hover a node | A summary card pops. | `motion-pop` |
| Item recorded | Its row rises in. | `motion-enter` (`useArrival`) |

Panning, zooming and Fit are direct. Reduce motion (OS and the app's own) sets every distance to 0 and every duration to 0.01 ms. Today's engine also runs drift, ambient pulses, activation spread and node fire (`docs/design/knowledge-graph-2.md` 1.6). The board draws none of them and SPEC 14 permits only live-cue loops tied to state: default is to keep the fire and the recall bursts (each traces to a run event) and remove drift and ambient pulses; confirm in section 11. Today they already stop in List, in a hidden window, and under reduced motion (`data-animating=false`).

## 8. Accessibility

- Graph: one Tab stop, `ul[role=listbox][aria-label="Knowledge graph"]` with `li[role=option]` per node laid over the canvas; roving `tabindex`; keys as in section 1. The board's DOM nodes are native `button`s with `aria-label` = the item name; the build keeps the listbox/option layer, which scales to 300 nodes (up to 300 drawn, then the focused, selected and active nodes, neighbours and the 50 largest). The hover card is `aria-hidden`: the spoken name says the same: "Acme Corp, organisation. Comes up 14 times: …. Press Enter to open."
- Colour is not the only key: kind is also said by name, by the kind chips, and by a mark (solid, ring, ring and dot) for kinds that share a colour (`kindMark`). Recorded against inferred is solid against dashed and also named in the row chip.
- List: one `role=listbox` `aria-label="Items"`; rows are options; roving focus; type-ahead; windowed.
- Details: `h2#knowledge-detail-heading` is the focus target; Esc on it goes back to the row or node. `knowledge-status` is the only live region. A "Linked to" row is a button named by item, relation and Recorded or Inferred.
- Switches: `.og-switch role="switch"` with `aria-checked` and `aria-label="Show inferred links"`. Origin chips are one exclusive group; the View control is `role="group"`.
- Forced colours: nodes use `CanvasText`, focus is a system ring (`neuralColors.ts:96-116`).
- Skip links "Show as list" and "Skip to detail" are clipped until focused.

## 9. Tests

| Script | Covers | Selectors to update or keep |
| --- | --- | --- |
| `e2e/knowledge.mjs` (759 lines) | list, filters, search, create, retire, restore, facts, relations, possible links, notes, history, delete, caps | List: `knowledge-view`, `knowledge-list`, `knowledge-row`, `knowledge-row-name`, `knowledge-row-prov`, `knowledge-group`, `knowledge-group-title` (removed), `knowledge-kind`, `knowledge-kind-all` (chips become a select in List), `knowledge-origin`, `knowledge-search`, `knowledge-count`, `knowledge-filters`, `knowledge-filters-more`, `knowledge-toolbar` (removed), `knowledge-main`, `knowledge-detail` (the `SidePanel` id goes to the details card), `knowledge-detail-body`, `knowledge-detail-name`, `knowledge-add-note`, `knowledge-add-item`, `knowledge-create*`, `knowledge-retire`, `knowledge-restore`, `knowledge-delete*`, `knowledge-fact*`, `knowledge-related`, `knowledge-relation*`, `knowledge-possible*`, `knowledge-history*` |
| `e2e/knowledge-graph.mjs` (795 lines) | the canvas, hover card, selection, zoom, keyboard, filters, limit, inferred links | `knowledge-neural`, `knowledge-neural-nodes`, `knowledge-node`, `knowledge-neural-card`, `knowledge-neural-card-count`, `knowledge-neural-zoom-in`, `knowledge-neural-fit`, `knowledge-neural-legend`, `knowledge-neural-legend-kind` (the Legend popover is removed: update to the kind chips and the key), `knowledge-neural-none`, `knowledge-skip-list`, `knowledge-limit*`, `knowledge-inferred-links`, `knowledge-view-switch` |
| `e2e/knowledge-run.mjs` (762 lines) | the Live Knowledge side tab, usage panel, settings clear | Not this page (`RunKnowledge` spec). Run it to confirm `KindMark` and `kindColor` still work there. |

Unit tests that must stay green: `shared/view/knowledge.test.ts`, the `lib/knowledgeNeural`, `knowledgeLimit`, `knowledgeList`, `knowledgePossible` tests. Add unit tests for any new pure helper (weekly count, age text, colour mapping to chart series).

## 10. Done when

- [ ] At 1440 px and 760 px, dark and light, both views match `../screens/Knowledge*.jpg` and `KnowledgeGraph*.jpg`: 320 px list plus details; graph plus 400 px details.
- [ ] Every element in section 3 is present, including the elements marked "Not designed: keep".
- [ ] Every interaction in section 4 works; nothing the old pane did is lost: inline edit, facts, relations (add, remove), possible connections (confirm, dismiss), linked notes, retire and restore with Undo, delete, History run link, add a note, add an item, show retired, inferred links, show new.
- [ ] The graph still draws on the existing canvas engine with the existing layout; nodes are round, kind coloured, sized by links; hover shows the card; click selects and fills the details; recorded edges solid and inferred dashed; the dense-graph rules in section 3 hold (the 60 most connected above 75, tiers at 300 and 800).
- [ ] The old `SidePanel`, filter column and band, kind groups, `KnowledgeChip`, Legend popover and `knowledge-*.css` chrome are deleted, not hidden.
- [ ] Item and node text is rendered as plain text only; hidden characters are handled as before.
- [ ] `motion-view` on a pick and a view change; reduce motion removes every cue.
- [ ] e2e selectors are updated in the same change; `npm run typecheck`, unit tests and `e2e/knowledge.mjs`, `knowledge-graph.mjs` pass.

## 11. Not designed or not verified

Not designed: keep today's behaviour.

- Add an item and its create form; Show retired; Show new; the recording indicator; the write notice with Undo; the Legend's kind names; the limit note; the skip links; every empty, error and loading state.
- Inline editing, Facts, linked Notes, Add a relation, Delete, relation and fact removal, History run links.
- Retired items' display (quiet row, "Retired" badge).
- Anything in `RunKnowledge` (a different page, `RunKnowledge`).

Conflicts and open questions:

1. Kinds. The board knows five kinds. The code has ten common kinds plus free-form kinds (`shared/view/knowledge.ts:112-151`: person, organisation, system, decision, risk, requirement, document, deadline, meeting, open-question) with eight colour slots and a mark for each. SPEC 13.2 maps five kinds to chart series s1 to s5 only. Needs the owner: how a system, requirement, document or free-form kind is coloured (default: keep the hash slot and mark, mapping slots to the five chart series plus the marks) and whether `kindColor` (also used outside this page) changes.
2. Notes are not drawn in today's graph (`knowledge-graph-2.md` 1.2, 4: "Only notes so far", "Notes are not drawn in the graph."). The board draws 32 Notes nodes and a Notes chip. Default: keep notes out of the graph.
3. The graph and its look: the board's nodes are DOM buttons; the build keeps the canvas engine (SPEC 13.2). The neural look, drift and ambient pulses (section 7) are open.
4. The list is grouped by kind today and flat on the board. Default: flat as drawn, order unchanged.
5. "Linked to" merges "Related" and "Possible connections". The board has no place for Confirm, Dismiss, "Add a relation" or "Remove". Section 3 proposes where; confirm.
6. The board's "Edit" button against today's in-place editing (section 4).
7. "Used in N runs" has no data (section 5).
8. "5 added this week" and "70 links": counting rules (links: recorded relations only, retired excluded, like `connectionDegrees`) are an assumption.
9. The board's Inferred switch is on in the sample; the app default is off.
10. Search placeholder: "Search what the team knows" (board) over "Name, fact or note" (code). The board's text is used; no SPEC rename covers it, so confirm.

Unverified (read, not run): hover card timings and the dense-graph table come from `docs/design/knowledge-graph-2.md` and code reading, not measurement; the code uses `docs/design/knowledge-graph-2.md` section 8 notes as written. I did not read `neuralEngine.ts` in full (1661 lines) or `KnowledgeRelated.tsx` beyond its header, labels and test ids. Live providers are not involved: all data is graph state in the store; live recording behaviour is unverified like the rest of the runtime. Light-theme state screens for the state boards were not drawn (only `Knowledge.light.jpg` and `KnowledgeGraph.light.jpg` exist).
