# Files (`Files`)

> The project's files: a narrow list on the left and the selected file filling the rest, with a toolbar that fits its type.

| | |
| --- | --- |
| Screens | `../screens/Files.dark.jpg`, `../screens/Files.light.jpg`, states: `../screens/Files.d1.dark.jpg` (diagram), `../screens/Files.s1.dark.jpg` (deck), `../screens/Files.c1.dark.jpg` (CSV table), `../screens/Files.i1.dark.jpg` (image), `../screens/Files.j1.dark.jpg` (JSON) |
| Reference markup | `../reference/Files.html` (Markdown file selected), `../reference/Files.d1.html`, `Files.s1.html`, `Files.c1.html`, `Files.i1.html`, `Files.j1.html` |
| Generator | `../source/p-files.mjs` (list, viewers, state machine), `../source/site.mjs` (frame helpers), `../source/p-pages.mjs:259` (board registration) |
| Replaces | `src/renderer/src/views/OutputsView.tsx` (whole file), `components/outputs/OutputsFilters.tsx`, `OutputsList.tsx`, `OutputsGrid.tsx`, `OutputStepper.tsx`, `styles/outputs-view.css`; reframes `components/outputs/OutputDetail.tsx` (toolbar and tab row) |
| Build stream | P8 Files, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![Files, dark](../screens/Files.dark.jpg)

Board names. The code calls this page "Outputs" (`views/OutputsView.tsx`, test ids `outputs-*`, `output-*`); the user-facing word is already "Files" (`OutputsView.tsx:382`). The ids stay. The board's main state (`Files`, `Files.m1` in the script) is a Markdown file. The five state boards are `d1` diagram, `s1` deck, `c1` CSV, `i1` image, `j1` JSON. There is no code or diff state; see section 11.

## 1. What it replaces

This page replaces the Files tab as it is today. Do not keep the old layout beside it.

Today (`views/OutputsView.tsx`):

- A left column: `OutputsFilters` (search, kind chips, run select, count line; `OutputsView.tsx:379`), a toolbar with the heading "Files", a sort select, a List / Grid switch and a Select chip (`OutputsView.tsx:381-392`), then a day-grouped `OutputsList` or an `OutputsGrid` (`OutputsView.tsx:411-415`).
- A right `SidePanel` (resizable, foldable to a rail, `persistKey="outputs"`, `OutputsView.tsx:438`) holding a prev / next `OutputStepper` and `OutputDetail` (`OutputsView.tsx:442-452`). `OutputDetail` has a heading, version text, a meta and provenance line, tabs (Preview, Versions, Notes), and an action toolbar (`components/outputs/OutputDetail.tsx:312-352, 404-419, 786-870`).
- Bulk select and delete (`OutputsView.tsx:242-307, 416-436`).

What is removed:

- The `SidePanel` wrapper and its rail, `OUTPUTS_PANE_COLLAPSE_BELOW_PX` (`OutputsView.tsx:30`) and the Larger-view-first approach to big previews. The viewer is now a card in the page grid.
- `OutputsFilters` as a separate band: its controls move into the context row (section 2).
- The "Files" `h2` toolbar title (`outputs-toolbar-title`, SPEC section 8 headers list) and `.outputs-chip` Select chip (becomes a button in the context row).
- Day group headings in the list (`outputs-group`, `outputs-group-title`): the board's list is flat. The sort select still groups by kind or A to Z where `outputGroups` does today (`lib/outputsList.ts`); see section 11.
- Kind chips (`outputs-kinds`, `outputs-kind`, `outputs-kind-all`): replaced by one Kind select (section 11 notes the test ids).
- The stepper bar above the viewer (`OutputStepper`, `output-stepper`). Moving between files is the list; Up and Down in the list keep working (section 4).

What is kept as it is (behaviour, hooks, store slices, IPC, test ids):

- Store: `outputsByProject`, `loadOutputs`, `setOutputs`, `outputSeenVersion`, `outputsFocus`, `clearOutputsFocus`, `openOutputItem` (`store/useAppStore.ts:309-346`). A live arrival is inserted without moving focus or selection, announced at most once per 5 s (`OutputsView.tsx:130-160`).
- `OutputDetail` and everything it owns: versions, notes, compare, edit, external edit, revise, the dirty guard (`confirmLeaveOutput`, `OutputDetail.tsx:143-152`), the More menu (`OutputActions.tsx`), the Larger view (`OutputViewer.tsx`). They move into the new frame and take the toolbar order in section 3. Nothing they do today is dropped.
- The viewers: `DocumentView`, `TextPreview`, `SheetView`, `SlideViewer`, `SvgPreview`, `ImagePreview`, the diagram viewer and its `Compare*` viewers (`ComparePanel`, `CompareText`, `CompareCells`, `CompareBlocks`, `CompareSlides`, `CompareTwoUp`), `ReviseDialog`, `NotesPanel`, `VersionsPanel`, `RunOutputs` (the Live Files tab, covered by the `RunFiles` page spec).
- IPC: `window.orgai.outputs.{preview, open, reveal, saveAs, update, restore, revise, reviseOptions, noteAdd, noteRemove, forget, watch, unwatch}` (grep of `components/outputs` and `OutputsView.tsx`). No new channel is needed by this page.
- Keyboard: Esc in the viewer returns to the list row; Esc is left to open popovers, dialogs and editors first (`OutputsView.tsx:357-372`). Escape leaves select mode (`OutputsView.tsx:271-276`). Type-ahead in the list (`titleTypeAhead`, `OutputsList.tsx:11`).
- Sort preference per project in `localStorage['orgai.outputsSort.<projectId>']` (`lib/outputsList.ts:126`) and the view-mode preference (`readViewMode`, `outputsViewKey`).
- Default selection: entering the tab selects the newest file with no focus move and no announcement (`OutputsView.tsx:326-332`). This is the board's "the first file is selected on arrival" rule (SPEC 6b).

## 2. Layout

Page frame as SPEC section 2: top bar (project name, kind chip, tabs, Files active), context row, then the page.

![Files, deck state](../screens/Files.s1.dark.jpg)

| Region | Class | Spec |
| --- | --- | --- |
| Context row | `.og-ctx` | Left: status sentence `<b>12 files</b> from 7 runs · 3 open notes` (`.og-sum`). Then the search (placeholder "Title, file, kind or role"), a Kind select ("All kinds", then "Markdown · 3" style options), a Run select ("All runs"), a List / Grid segmented control. Right: a "Select" button (the only action, secondary). |
| Page body | `.og-live.is-files` | Two columns: `340px minmax(0, 1fr)` (`orgai.css:375`), gap is the page gutter, height fills the window (`min-height: 480px`, one scroller per card). |
| List card | `.og-card.og-dock` | Title row "Files" with count badge and a Sort select ("Newest first", "Name", "Kind") right-aligned. Body `.og-dock-scroll > .og-list` scrolls by itself. |
| Viewer card | `.og-card.og-dock.og-pv.is-<kind>` | Header row, inset tabs, then one `.og-pv-pane.k-<kind>` (toolbar `.og-pv-bar`, stage `.og-pv-stage`, optional thumbnails). Only the stage and the list scroll; the page does not. |

Viewer kinds in the markup: `is-doc`, `is-diagram`, `is-deck`, `is-sheet`, `is-image`, `is-json` (`orgai.css:381`).

Breakpoints (page container, SPEC section 2): at 1100 px or less the grid is one column and the viewer drops below the list (SPEC 6b). At 760 px controls grow to 44 px. The list keeps its own scroll until 1100 px, then the page scrolls as one.

The Grid view keeps today's `OutputsGrid` content. Not designed: the board draws only the list. Build the grid inside the list card's place using `.og-auto` tiles (`.og-tile` with a thumbnail, name, meta line) from `OutputThumb`/`useOutputThumb`; the older sketch in `../source/p-pages.mjs:138-150` (not a board) shows tiles and a narrow viewer. Section 11 lists it as open.

## 3. Elements

### Context row

| Element | Classes | Shows (data and where it comes from) | States | Behaviour |
| --- | --- | --- | --- | --- |
| Status sentence | `.og-sum` | "N files from M runs · K open notes": `countLine`-style text from the filtered rows (`lib/outputsList.ts`, `OutputsView.tsx:105`); runs from `runOptions`; open notes from `RunOutput.openNoteCount`. | Filtered: "N of M files". | Polite announcement on filter change (`OutputsView.tsx:122-128`). |
| Search | `.og-search` | Placeholder "Title, file, kind or role". Id `outputs-search`. | Empty, typing, has text. | Same matching as today (`outputSearchTerms`, `lib/outputs.ts:59`). |
| Kind select | `.og-select` | "All kinds" plus one option per kind present with its count (`kindCounts`). | Closed, open. | Replaces the kind chip row. Sets `filter.kinds`. |
| Run select | `.og-select` | "All runs" plus runs (`runOptions`). Id `outputs-run-filter`. | Closed, open. | A run filter whose run has no files is cleared (`OutputsView.tsx:107-109`). |
| View switch | `.og-seg` | "List", "Grid". Id `outputs-view-switch`. | List selected on arrival. | Selected is colour, not weight (SPEC 13.2). Kept per project (`outputsViewKey`). |
| Select | `.og-btn` | "Select". Id `outputs-select-toggle`. | Off, pressed, disabled when there are no files. | Enters select mode (checkboxes in the list, bulk bar). |

### List card

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Title row | `.og-card-h` | "Files", count badge (all files, 12 on the board), Sort select. Id `outputs-sort`. | Sort: Newest first (default), Oldest first, Name A to Z, By kind (`OUTPUTS_SORT_OPTIONS`, `lib/outputsList.ts:120-125`). | The board lists three sorts; keep all four. |
| File row | `button.og-row` (`is-selected`) | `.og-ficon` kind tag (MD, DGM, DECK, CSV, IMG, JSON; others use the tag from `ExtBadge` / `OutputKindIcon`: DOC, XLS, SVG, TXT, PDF, FILE), title, one meta line "kind · version · one fact" (age, "1 open note", "8 slides", "4 rows", "512 × 512", "14 lines"). | Selected, hover, focus, checked (select mode), new version badge (`isNewVersion`), missing file. | Click selects; Enter also moves focus to the viewer heading. Today's meta is `rowMetaLine` (kind, `vN`, "N versions", size; `lib/outputsList.ts:162`). The board's "one fact" is new for slides, rows, pixels and lines (section 5). |
| Row menu | context menu | "Open", "Open in default app", "Show in folder", "Copy path" (`OutputsList.tsx:51-64`). | Opens on right click or the menu key. | Kept. Ids `output-row-menu`, `output-row-open`, `output-row-open-app`, `output-row-reveal`, `output-row-copy-path`. |
| Show more | `.og-btn` | "Show 300 more" past 300 rows (`OUTPUTS_PAGE`, `OutputsList.tsx:268`). | | Kept. Id `outputs-more`. |
| Bulk bar | `.og-line` at the card foot | "N selected", "Select all shown", "Delete", "Cancel" (`OutputsView.tsx:421-436`). Ids `outputs-bulk-bar`, `outputs-bulk-count`, `outputs-select-all`, `outputs-bulk-delete`, `outputs-select-cancel`. | Delete is the `danger` button; disabled with 0 selected or while busy. | Delete asks first through `useDeleteOutputs` (permanent delete: confirm what and that it cannot be undone). The result region `outputs-bulk-result` stays. |
| Empty | `.og-empty` | "No files yet." with "Files agents produce appear here." Id `outputs-empty`. Filter miss: "No files match." with "Clear the filters" (`outputs-empty-filter`, `outputs-clear-filters`). Loading: "Looking…". | | One muted line, no icon (SPEC section 3). |

### Viewer card header and tabs

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Title | `.og-card-h h2` | File title (`output.title`, hidden characters shown with the existing badge, `OutputDetail.tsx:793-805`). Id `output-detail-heading`, `tabIndex -1`. | | Receives focus on Enter from the list. |
| Meta | `.og-mono .og-muted` | "kind · v3 · role · R13" (the board shows the maker role and run tag, e.g. "Markdown · v3 · Implementer · R13"). Today: `outputMetaLine` plus `currentProvenance` (`OutputDetail.tsx:814-834`); the run tag is a button (`output-run-link`, opens the run). | | Keep the run link. |
| Edit | `.og-btn.is-sm` | "Edit". Today's `primaryAction` shows one of Edit / "Edit in Word|Excel|PowerPoint" / Open / "Ask the team to revise…" (`lib/outputToolbar.ts:35-45`). | Shown for editable kinds only (`OUTPUT_EDITABLE_KINDS`: markdown, text, csv, json, mermaid, svg); Office kinds show "Edit in {app}"; hidden otherwise. Disabled with a visible reason when not current, too large or missing (`EditReason`, `output-edit-reason`). | Ids `output-edit`, `output-edit-external`. Opens the editor in the stage (`OutputEditor`, `output-editor`, `output-edit-bar`). |
| Ask the team to revise | `.og-btn.is-sm` | "Ask the team to revise" (today "Ask the team to revise…" with an ellipsis; "Ask the team to revise the current version…" on an old version, `OutputDetail.tsx:303`). | Hidden for image, pdf, other (`canReviseFallback`, `lib/outputs.ts:88`). | Opens `ReviseDialog` (`output-revise`, `output-revise-dialog`). |
| Open | `.og-btn.is-ghost.is-sm` | "Open". | Hidden when `!canOpenOutput` (svg and `other` are not openable, `lib/outputs.ts:67`). | `outputs.open`. Id `output-detail-open`. |
| More | `.og-btn.is-ghost.is-sm` icon | Not on the board. "Not designed: keep, place it at the right end of the header." Menu: Edit, Edit in {app}, Open, Revise (whichever is not shown as a header button), "Show in folder", "Save as…", "Copy path", "Rename…", "Copy source", "Remove from list", "Delete file…" (`OutputActions.tsx:129-175`). Ids `output-more`, `output-actions`, `output-reveal`, `output-save-as`, `output-copy-path`, `output-rename`, `output-copy-source`, `output-forget`, `output-delete`. | | Menu: `motion-pop`. |
| Larger view | icon button | Not on the board. Today a "Larger view" button opens the file in a modal (`OutputViewer.tsx`, ids `output-detail-expand`, `output-dialog`, `output-open-large`). "Not designed: keep, place it beside More." It is the only place the full-window diagram, the diagram's overview map and the notes drawer exist today. Whether it stays is a question for the owner (section 11); the default is that it stays. | | Unchanged. |
| Tabs | `.og-tabs.is-inset > .og-tab` | "Preview", "Versions · n", "Notes · n". n for Versions is `versionCount`; n for Notes is the open note count (`OutputDetail.tsx:407-413`). Ids `output-tab-preview`, `output-tab-versions`, `output-tab-notes`. | Active tab has the underline. | Body swaps with `motion-view`. |

### Toolbar and stage per type

Added 2026-12-12: the same viewers open in the run's file sheet. For it P8 also builds a compact form of each toolbar,
the Word page on white paper and the PDF view: [FileSheet](FileSheet.md) sections 3.3, 3.4 and 5.2.

One row, `.og-pv-bar`: view switch first, then tools, copy and export pushed right (`spacer`). Controls are 28 px (`is-sm`).

#### Markdown, Word, plain text (state `Files`, `Files.m1`)

![Markdown](../screens/Files.dark.jpg)

| Control | Board | Today | New or existing |
| --- | --- | --- | --- |
| View switch Read / Source | `Read`, `Source` | Markdown only: `Rendered`, `Source` segmented control (`TextPreview.tsx:255-265`, id `output-md-view`). Word (`DocumentView`) and text have no switch. | Changed. Label: the board says "Read", the code says "Rendered"; keep "Rendered" until the owner confirms (section 11). Word and plain text gain a Read / Source switch only if there is a source: Word has none, so for `docx` hide the switch. |
| Outline | button | None. | New, renderer only. Lists headings of the rendered document (`DocumentView` blocks, `RenderedMarkdown` headings) and scrolls to one. |
| A− / A+ | buttons | None. | New, renderer only. Text size of the stage; stored as a per-user view preference (not per file). |
| Find | button | None. | New, renderer only. Find in the stage text. |
| Copy | button | "Copy source" in More (`output-copy-source`, `SOURCE_KINDS`). | Existing action, now on the bar for text kinds. Word: copying text is new (section 11). |
| Stage | `.og-doc` reading column, 72 characters, 14/23 | `output-md`, `output-doc` regions with `role="group"`, caret browsing (`useBlockCursor`). | Restyled. Keep the block cursor for notes (`output-doc`, `output-md-rendered`). |

#### Diagram (state `d1`)

![Diagram](../screens/Files.d1.dark.jpg)

| Control | Board | Today | New or existing |
| --- | --- | --- | --- |
| View switch | Diagram / Split / Source | Same three options (`diagram/DiagramToolbar.tsx:16-20`, id `diagram-mode`). | Existing. |
| Zoom | `−`, `100%`, `+`, Fit | `ZoomBar`: zoom out, readout, zoom in, Fit to window, Actual size (`ZoomControl.tsx`, ids `output-zoom-out`, `output-zoom-in`, `output-zoom-fit`, `output-zoom-actual`, `output-zoom-readout`). | Existing. "Actual size" is not on the board: keep it. Zoom is direct, no transition (SPEC 14.4). |
| Export | ghost button, right | `ExportPopover` / `ExportMenuItems` (`DiagramToolbar.tsx:122, 153`, ids `diagram-export`, `diagram-copy-svg`). Today inside the More menu in the panel (`context === 'detail'`, `DiagramToolbar.tsx:110`). | Existing, moved to the bar. |
| Not on the board | | Overview toggle (`diagram-overview-toggle`), "Light drawing" switch (`diagram-light-toggle`), "Copy source" (`diagram-copy-source`), "Full window" (`diagram-fullscreen`, Larger view only). | Not designed: keep in a "More diagram actions" menu at the right of the bar (`diagram-more-menu`, `diagram-more`). |
| Syntax error | amber tile above the source with "Ask the team to fix it" | `DiagramError.tsx`: "Syntax error on line N", "Go to line N" (`diagram-goto-line`), "Ask the team to fix it" (opens Revise). The old sketch (`../source/p-pages.mjs:149`) shows the tile; it is not on a board. | Existing, restyled as an amber `.og-tile`. |
| Marks (ink, box, circle) and notes | none | Pane-only mark tools (`pane/MarkTools.tsx`, ids `mark-tools`, `mark-tool-box`, `mark-tool-circle`, `mark-tool-select`) and the Add note control (`NoteTools.tsx`). | Not designed: keep. In this page `OutputDetail` runs with `surface="detail"`, so `NoteTools` shows ("Add note", "Mark an area", `output-note-region`). Place them in the bar after the zoom group. |
| Stage | centred drawing (`.og-flow` in the sketch; the build renders the real Mermaid SVG) | `MermaidView`, `diagram-viewport`. | Existing. |

#### Deck (state `s1`)

![Deck](../screens/Files.s1.dark.jpg)

| Control | Board | Today | New or existing |
| --- | --- | --- | --- |
| Previous / Next | `‹`, `›` | `IconButton` "Previous slide" / "Next slide" (`SlideViewer.tsx:156-160`, ids `slide-prev`, `slide-next`). | Existing. |
| Counter | "Slide 2 of 8" (mono) | `slideCounter`, `role=status`, id `slide-counter`. | Existing. |
| Slide / Grid | segmented | None in the detail pane: a thumbnail strip is always shown (`SlideStrip`, ids `slide-strip`, `slide-thumb`). | New (Grid view of all slides is renderer only, reusing `SlideStage` and the slide data already loaded). |
| Speaker notes | ghost button | A "Speaker notes" disclosure toggle under the stage (`SlideViewer.tsx:179-195`, ids `slide-notes`, `slide-notes-body`, "This slide has no speaker notes."). | Existing, moved to the bar. |
| Present | primary-weight button, right | None found in `components/outputs`. | New. Renderer only: full-window slide show. Section 11 (unverified: scope, keys). |
| Revise this slide | none | `slide-revise` opens Revise scoped to the slide (`SlideViewer.tsx:162-175`). | Not designed: keep, place after Speaker notes. |
| Fidelity note | none | `slide-fidelity` text under the stage. | Not designed: keep as a muted line under the thumbnails. |
| Thumbnails | `.og-thumbs` under the stage, current is `is-on` | `SlideStrip` (vertical when wide, `SlideViewer.tsx:205`). | Restyled; horizontal under the stage as drawn. |
| Stage | One 16:9 slide on white (`.og-slide`) | `SlideStage`. | Existing. Slides are always white in both themes. |

#### CSV (state `c1`) and Excel

![CSV](../screens/Files.c1.dark.jpg)

| Control | Board | Today | New or existing |
| --- | --- | --- | --- |
| View switch | Table / Raw | CSV renders as a table (`TextPreview` CSV grid, `output-csv-table`); raw text is the editor. No switch. | New switch, renderer only. Raw uses the existing text `Pre`. |
| Filter rows | search, 180 px | None. | New, renderer only (filters the loaded rows). |
| Count | "4 rows · 4 columns" mono | None in the viewer (the "N rows" fact is new, section 5). | New, renderer only. |
| Wrap | ghost | None. | New, renderer only. |
| Copy | ghost | "Copy source" in More. | Existing action on the bar. |
| Sheet tabs (Excel) | "sheet tabs for a workbook" | `SheetView` sheet tabs (`output-sheet-tab`, label "Sheets", `output-sheets`). | Existing. |
| Stage | `.og-table`, sticky header, numbers right-aligned mono | `output-sheet-table`, grid role with a cell cursor (`role="grid"`, `aria-readonly`). | Restyled; keep the grid role and keyboard cursor (`useBlockCursor`). Keep truncation notes (`output-sheet-more-rows`, `output-sheets-more`, `output-sheet-formula-note`). |

#### Image and SVG (state `i1`)

![Image](../screens/Files.i1.dark.jpg)

| Control | Board | Today | New or existing |
| --- | --- | --- | --- |
| Zoom | `−`, `100%`, `+`, Fit, Actual size | `SurfaceToolbar` with `ZoomBar` ("Image controls", `ImagePreview.tsx:31-32`; "Drawing controls" for SVG, `SvgPreview.tsx:59`). | Existing. |
| Background | Checker / Dark / Light | None. | New, renderer only (a view preference, not saved with the file). |
| Size and weight | "512 × 512 · 18 KB" mono | Bytes are in the meta line; pixel size is not shown. | Weight exists (`output.bytes`); pixel size is read from the decoded image in the renderer. |
| View switch | none | none | |
| Marks | none | Image and SVG take area marks (`OUTPUT_INK_KINDS`: pptx, image, svg, mermaid; `InkLayer`, `output-region-layer`). | Not designed: keep. |
| Stage | Centred on a checkerboard | `output-image` / `output-svg-img` (a data URL in an `<img>`). | Restyled. Media rule: see section 8 and 11. |

#### JSON and code (state `j1`)

![JSON](../screens/Files.j1.dark.jpg)

| Control | Board | Today | New or existing |
| --- | --- | --- | --- |
| View switch | Tree / Raw | Raw text only (`TextPreview` `Pre`, id `output-text`). | Tree view is new, renderer only (parse in the renderer; on a parse error stay on Raw with a muted line). |
| Expand all / Collapse all | ghost | None. | New with Tree. |
| Wrap | ghost | None. | New. |
| Copy | ghost | "Copy source" in More. | Existing action on the bar. |
| Stage | `.og-code.og-json`, mono 13/21, keys in `--accent-text` | `output-text`. | Restyled. Plain `text` and code-like files use the same stage and Raw only. |

### Tab bodies

| Tab | Today | In the new frame |
| --- | --- | --- |
| Preview | The viewers above. | The `.og-pv-pane` for the kind. |
| Versions · n | `VersionsPanel` (`output-versions`): a row per version with "View" (`output-version-view`), "Compare" with the current (`output-version-compare-current`), name field (`output-version-name`), "Restore" (`output-version-restore`), "Viewing" badge, "Pick to compare". An older version shows a banner "Back to current" / "Restore this version" (`output-old-version`, `output-back-current`, `output-restore`). Compare replaces the tab body with `ComparePanel` ("Compare" pickers, swap, close; viewers per kind: text, cells, blocks, slides, two-up images). | Unchanged behaviour. Not on a board: rows are `.og-row`, the old-version banner is an `.og-tile` above the toolbar, compare fills the stage with a "Back" ghost button. |
| Notes · n | `NotesPanel` (`output-notes`): composer (`output-note-composer`), filter "Show notes" (`output-notes-filter`), each note with Resolve, Edit, Delete, "Include in the revision", "Revise" for selected notes (`output-notes-revise`), notes on other versions. | Unchanged. The board shows the tab with a count only. |

## 4. Interactions

| Interaction | Result | Status |
| --- | --- | --- |
| Open the tab | `loadOutputs(projectId)`; selects the newest file in the current sort and filter; no focus move. | Exists (`OutputsView.tsx:73-75, 326-332`). |
| Click a row | Selects it. The viewer fades in with a 4 px rise (`motion-view`); selection in the list is instant. A dirty editor asks first (`confirmLeaveOutput`). | Exists (`OutputsView.tsx:197-240`, `leaveThen`); motion is changed. |
| Enter on a row | Selects and moves focus to the viewer heading (`#output-detail-heading`). | Exists (`OutputsView.tsx:166-176`). |
| Up / Down, Home / End, letters in the list | Roving focus; type-ahead by title. Rows are one `role=listbox`. | Exists (`OutputsList.tsx`, `titleTypeAhead`). |
| Prev / next file | The stepper is removed. The keys handled by `stepKeyHandler` on the viewer (`OutputsView.tsx:354, 357`) stay. | Changed: the on-screen stepper is deleted, the key handler stays (section 11, unverified which keys). |
| Esc in the viewer | Returns focus to the row. Popovers, dialogs, the editor and overlays take their own Esc first. | Exists (`OutputsView.tsx:357-372`). |
| Search, Kind, Run, Sort, List / Grid | Update the filter state; the list animates only arrivals. A deep link (`openOutputItem`) clears a filter that hides its target. | Exists (`OutputsView.tsx:78-109, 334-342`); Kind is a select now. |
| Select, tick rows, Delete | As today; Esc leaves select mode; deleted ids leave the list and focus moves to the next row, else the search. | Exists (`OutputsView.tsx:242-307`). |
| Edit | Opens the editor in the viewer; Save writes a new version (`outputs.update`); Close asks first when dirty. External edit for Office files (`output-edit-external`, `ExternalEditStatus`). | Exists (`OutputDetail.tsx:312-324`, `OutputEditor.tsx`). |
| Ask the team to revise | Opens `ReviseDialog` ("What to change": the whole output / the part I selected; "Send to"). Calls `outputs.revise` / `outputs.reviseOptions`. A revision in progress shows `RevisionStatus` (`output-revision-pending`). | Exists (`ReviseDialog.tsx`). |
| Open, Show in folder, Save as, Copy path, Rename, Remove from list, Delete file | As today through the More menu and `outputs.*` IPC. | Exists (`OutputActions.tsx`). |
| Versions, Restore, Compare, Name a version | As today. | Exists (`VersionsPanel.tsx`, `ComparePanel.tsx`). |
| Notes: add, mark an area, resolve, delete, send for revision | As today. | Exists (`NotesPanel.tsx`, `NoteTools.tsx`, `NoteComposer.tsx`). |
| Zoom, Fit, Actual size, next slide, scroll | Direct, no transition. Wheel zoom with a modifier in the panel, plain wheel zoom in the Larger view (`DiagramViewer.tsx:252`). | Exists. |
| Read / Source, Table / Raw, Tree / Raw, Slide / Grid, Checker / Dark / Light | View switches in the bar. Selected is colour only. | Markdown and diagram exist; the others are New. |
| Outline, A−, A+, Find, Filter rows, Wrap, Expand all, Collapse all, Present | | New (section 5). |
| Back / Forward, Alt+Left, Alt+Right | Step through visited places including the selected file. | Not designed for Files: the app history is owned by the frame (SPEC 13.1); the selected file is a visited place only if the frame spec says so. |

## 5. New functionality

All of this is renderer only. No new shared types, IPC or main-process work, and no spend. The rule for the renderer sees normalized data applies: the viewer reads `outputs.preview` results already defined in `src/shared/types.ts` (`OutputPreview` kinds document, sheets, text, svg, slides, image, none).

| Item | What the user gets | Where it is built |
| --- | --- | --- |
| Context row with Kind and Run selects | One filter row; the kind chip row goes. | `OutputsView.tsx` rewrite. Reuses `filterOutputs`, `kindCounts`, `runOptions`. |
| Flat list with a "one fact" meta line | "kind · version · fact". Facts: open notes (`openNoteCount`), slides (slide count), rows (CSV), pixels (image), lines (JSON, text). | Slide, row, pixel and line counts are not on `RunOutput` today. Either compute them in the renderer after the preview loads (a row then shows the fact only for the file already previewed) or add fields in `src/shared/types.ts` and fill them in main when the file is indexed. Unresolved: decide with the build plan; the default is the age or note count only until a count is known. |
| Outline, A−, A+, Find | Navigation and reading tools on Markdown, Word and text. | New toolbar controls plus an outline popover. |
| Slide / Grid, Present | A grid of all slides and a full-window slide show. | `SlideViewer`, `SlideStage`. Present is a new full-window mode; it needs the same escape and focus rules as the Larger view dialog. |
| CSV Table / Raw, Filter rows, counts, Wrap | A quick look into a table. | `TextPreview` CSV branch and `lib/csvGrid.ts`. |
| JSON Tree, Expand all, Collapse all, Wrap | Browse JSON. | New component; parse in the renderer, cap size like `editBlockedReason` (`lib/outputs.ts:93`). |
| Image background and size line | Checker / Dark / Light and "512 × 512 · 18 KB". | `ImagePreview`, `SvgPreview`. |
| Header buttons all visible | Edit, Ask the team to revise and Open together when each applies, instead of one primary plus a menu. | `OutputDetail.tsx` `Toolbar`; `primaryAction` stays for which one is the filled button. |

Project rules that apply: untrusted text (file titles, notes, document and slide text, JSON keys and values, diagram source) is plain text only: React text, never HTML, and never built into selectors or styles; hidden characters stay visible through `showHidden` (`OutputDetail.tsx:793`). The renderer only sees normalized `RunEvent`s: the Files list updates from `output.created` and `outputs:changed` through the store, not from adapter events. Revise and Edit do not spend directly; "Ask the team to revise" sends a request to a run through `outputs.revise`, which main gates as it does today. Permanent deletes ("Delete file…", bulk Delete) confirm first and name what is deleted.

## 6. Copy

Exact strings from the board (`../source/p-files.mjs`). A mark in the last column means the code differs.

| Where | String | Code |
| --- | --- | --- |
| Context sentence | `12 files` (bold) ` from 7 runs · 3 open notes` | Today: `countLine` ("N of M files", `OutputsView.tsx:105`). New sentence. |
| Search placeholder | "Title, file, kind or role" | Same (`OutputsFilters.tsx:96`). |
| Kind select | "All kinds", "Markdown · 3", "Diagram · 4", "Deck · 1" | Today chips use `kindChipLabel` ("Word", "Excel", full label otherwise). |
| Run select | "All runs" | Same. |
| View | "List", "Grid" | Same (`OutputsView.tsx:31-34`). |
| Button | "Select" | Same. |
| List card | "Files", sort "Newest first", "Name", "Kind" | Code also has "Oldest first", "Name, A to Z", "By kind" (`lib/outputsList.ts:120-125`): the code's labels win. |
| Header buttons | "Edit", "Ask the team to revise", "Open" | Code: "Ask the team to revise…" (with ellipsis). Keep the code's. "Edit in Word|Excel|PowerPoint" stays. |
| Tabs | "Preview", "Versions · 3", "Notes · 0" | Code renders a count badge (`TabItem.count`), not "· n". Keep the badge. |
| Markdown bar | "Read", "Source", "Outline", "A−", "A+", "Find", "Copy" | Code switch is "Rendered" / "Source". Flag. |
| Diagram bar | "Diagram", "Split", "Source", "−", "100%", "+", "Fit", "Export" | Same switch labels. |
| Deck bar | "‹", "Slide 2 of 8", "›", "Slide", "Grid", "Speaker notes", "Present" | Code counter: `slideCounter`. Labels "Previous slide", "Next slide". |
| CSV bar | "Table", "Raw", "Filter rows", "4 rows · 4 columns", "Wrap", "Copy" | New. |
| Image bar | "−", "100%", "+", "Fit", "Actual size", "Checker", "Dark", "Light", "512 × 512 · 18 KB" | Code: "Fit to window". |
| JSON bar | "Tree", "Raw", "Expand all", "Collapse all", "Wrap", "Copy" | New. |
| Empty / errors | "No files yet." / "Files agents produce appear here."; "No files match." / "Clear the filters"; "Looking…"; "Select a file to preview it." | Not on the board; keep today's (`OutputsView.tsx:394-410, 455`). |
| Preview problems | "Could not load the preview." / "Try again"; "The file is gone from {relPath}. It was moved or deleted outside OrgAI." | Keep (`OutputPreview.tsx:109-113`, `OutputDetail.tsx:838`). |

Sample data on the board (Migration guide, Request flow, Project deck, Load test report, Logo, Config, API reference, Large system map and every figure) is invented.

## 7. Motion

From SPEC 14.4 "Files":

| What moves | How | Recipe |
| --- | --- | --- |
| Pick a file | The viewer fades in with a 4 px rise; list selection is instant. | `motion-view` on the `.og-pv-pane` (`orgai.css:1005`). |
| Zoom, next slide, scroll | Direct, no transition. | none |

Also from SPEC 14.2: a file row that arrives while you look uses `motion-enter` with the `useArrival` hook; a row that leaves (removed, deleted) uses `motion-exit` then `motion-collapse` through `useExitPresence`. The viewer card body swap is keyed by file id so it fades once per pick, never when the same file updates. Tab switches inside the viewer are `motion-view`. Dialogs (Revise, delete confirm, the Larger view) use the dialog recipe. Reduce motion sets every distance to 0 and every duration to 0.01 ms. No board loop is part of the app.

## 8. Accessibility

- Keep the list as one `role=listbox` with `aria-label="Files"` and `aria-multiselectable` in select mode (`OutputsList.tsx:240`). Rows are native buttons on the board (`button.og-row`); keep the roving focus behaviour and the option semantics already implemented.
- The viewer heading `#output-detail-heading` is the focus target of Enter. The tab row keeps `Tabs` with `label="Output views"` (`OutputDetail.tsx:416`).
- Toolbars: `role="group"` with `aria-label` ("Output actions"); the diagram bar is `role="toolbar"` with arrow-key roving (`DiagramToolbar.tsx:129`). New bars use the same rule: one `role="toolbar"` per type, `aria-label` such as "Document controls".
- Segmented controls are radio groups (`.og-seg role="group"`), selected state by `aria-checked` or `aria-pressed`, never by weight.
- Stages: the Markdown and Word stage is a focusable `role="group"` with the file title in its name (`DocumentView.tsx:242`, `TextPreview.tsx:225`); tables keep `role="grid"` with `aria-readonly` (`TextPreview.tsx:107`); the diagram has `role="img"` with a label on the board (`aria-label="Request flow: client, rate limiter, memos route, store"`) and the real viewer keeps `diagram-viewport`; the image stage is `role="img"` (`aria-label="Logo preview"`); thumbnails are `aria-label="Slides"`.
- Announcements: one polite region `outputs-status` for counts, new files and "Updated X to version N" (`OutputsView.tsx:462`); each detail has `output-live`; the notice `output-notice` is `role=status`. The slide counter is `role=status`.
- Focus rings stay instant; focus never moves because a file arrived.
- Color: the slide stage is white in both themes; contrast of text on it is fixed by the slide, not the theme.

## 9. Tests

e2e scripts that drive this page (selectors listed are the ones found by searching each script; update them in the same change):

| Script | Covers | Selectors that change or must survive |
| --- | --- | --- |
| `e2e/outputs.mjs` (1217 lines) | list, filters, kinds, runs, select mode, bulk delete, detail, diagram, Markdown, sheets, Larger view, Live Files tab | `outputs-view`, `outputs-list`, `outputs-grid`, `outputs-group-title` (removed), `outputs-kinds`, `outputs-kind`, `outputs-kind-all` (kind chips go: update to the Kind select), `outputs-search`, `outputs-run-filter`, `outputs-view-switch`, `outputs-count`, `outputs-select-toggle`, `outputs-select-all`, `outputs-bulk-*`, `outputs-empty`, `outputs-clear-filters`, `outputs-detail` (the `SidePanel` test id goes: it names the viewer card), `output-stepper`, `output-prev`, `output-next`, `output-position` (stepper removed), `output-detail-expand`, `output-md-view`, `output-mermaid-zoom`, `output-zoom-*`, `diagram-*` |
| `e2e/outputs-versions.mjs` | Versions tab, compare, restore, rename, delete, dirty guard | `output-tab-versions`, `output-version-*`, `output-old-version`, `output-back-current`, `output-restore`, `output-guard-discard`, `output-rename-*`, `output-delete*`, `outputs-main`, `outputs-detail` |
| `e2e/outputs-notes.mjs` | Notes tab, marks, revise from notes | `output-notes*`, `output-note-*`, `mark-tool-*`, `output-region-layer`, `output-pane` (Live side) |
| `e2e/outputs-slides.mjs` | slides stage, strip, notes | `output-slides`, `slide-stage`, `slide-prev`, `slide-next`, `slide-counter`, `slide-notes`, `slide-notes-body`, `slide-strip`, `slide-thumb`, `slide-fidelity`; the strip moves under the stage and notes move to the bar |
| `e2e/outputs-pane.mjs` (1648 lines), `outputs-edit.part.mjs`, `outputs-revise.part.mjs`, `outputs-compare.part.mjs` | the Live Files pane, editors, revise dialog, compare | Mostly the Live side (`RunFiles` spec). Edit, revise and compare selectors must survive unchanged. |
| `e2e/transcript-media.mjs` | returned media in the transcript (`transcript-media`, `transcript-image-unavailable`) | Not driven by this page; run it to confirm the media rule still holds. |

Unit tests beside code that must stay green: `components/outputs/previewStatus.test.ts`, `SvgPreview.test.ts`, `store/outputsStore.test.ts`, the `lib/outputsList` and `lib/outputs` tests. Add unit tests for any new pure helper (JSON tree builder, outline from blocks, CSV filter, image size line).

## 10. Done when

- [ ] At 1440 px and 760 px, dark and light, the page matches `../screens/Files.dark.jpg`, `Files.light.jpg` and the five state screens: context row, 340 px list card, viewer card, toolbar order.
- [ ] Every element in section 3 is present, including the controls marked "Not designed: keep".
- [ ] Every interaction in section 4 works; nothing from Versions, Notes, Compare, Revise, Edit, external edit, Rename, Save as, Show in folder, Remove from list, Delete file or bulk delete is lost.
- [ ] The first file is selected on arrival; the viewer is never empty when there are files.
- [ ] The old `SidePanel`, stepper bar, kind chip row, day group headings and `.outputs-*` styles are deleted, not hidden.
- [ ] Picking a file fades the viewer in (`motion-view`); zoom, slide changes and scrolling have no transition; reduce motion removes all movement.
- [ ] Image and SVG previews still come from data URLs the main process returned (`outputs.preview`); no provider URL is fetched and no provider path is opened.
- [ ] Test ids in section 9 that survive are unchanged; the e2e scripts pass after selectors are updated; `npm run typecheck` is clean; unit tests pass.

## 11. Not designed or not verified

Not designed: keep today's behaviour.

- The "More" menu, the "Larger view" button, "Revise this slide", the slide fidelity note, diagram Overview / Light drawing / Copy source / Full window, mark and note tools, the old-version banner, Compare, the editors and external edit status, the revision pending status, `output-notice` and the bulk result region. All keep their behaviour and move to the nearest group.
- The Grid view layout and the select mode in it.
- Loading, error, missing-file and no-preview states (`output-preview-none`, `output-missing`).
- Back / Forward (frame-level).

Conflicts and open questions:

1. State names. The brief called `d1` a document and `c1` code or a diff. The board's script maps `d1` to a diagram, `c1` to a CSV table and `j1` to JSON; there is no code or diff state. The diff-like view is the Compare viewers (no board). Section 3 follows the board.
2. "Read" (board and SPEC 6b) against "Rendered" (code, `TextPreview.tsx:260`). SPEC 13 lists no rename. Default: keep "Rendered" until the owner confirms.
3. Day group headings are gone on the board; the code groups by day (`outputGroups`). Flat is what the board shows. Confirm that sorts "By kind" and "Name" still show group headings (`.og-group`).
4. "Larger view" is not on the board. With the file as the page it may be redundant, but it is the only home of full-window diagrams and the notes drawer. Default: keep.
5. "One fact" in each row (slide, row, pixel, line counts) has no data source today (see section 5).
6. "Present", Word "Copy", JSON Tree and Find have no existing code to check against: their behaviour is the build plan's to define; this spec only fixes where they sit.
7. The Select chip and bulk bar placement in the new frame: the board draws "Select" in the context row only; where the bulk bar sits is not drawn (default: pinned at the foot of the list card).
8. Selected file as a visited place for Back / Forward.

Unverified (read but not run): all behaviours above come from reading code and scripts; no e2e script was run. Keyboard step keys (`stepKeyHandler`, `OutputStepper.tsx`) were not read in detail. Whether `OutputKindIcon` / `ExtBadge` produce the board's two- to four-letter tags (MD, DGM, DECK, CSV, IMG, JSON) was not checked. Light-theme screens for the state boards were not drawn (only `Files.light.jpg` exists).
