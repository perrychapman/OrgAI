# File sheet (`RunFileArrives`, `RunFileTypes`, `RunFileActions`)

> When a run makes a file, a card appears in the conversation and the file opens beside it in a sheet: the file drawn the way its own app draws it, that kind's controls in one bar, and one box to ask the team for a change.

| | |
| --- | --- |
| Screens | `../screens/RunFileArrives.dark.jpg`, `../screens/RunFileArrives.light.jpg`, states: `../screens/RunFileArrives.t6.dark.jpg` (arrives), `../screens/RunFileArrives.t13.dark.jpg` (sent), `../screens/RunFileArrives.t15.dark.jpg` (version 2), `../screens/RunFileArrives.t17.dark.jpg` (CSV), `../screens/RunFileArrives.t23.dark.jpg` (peek); `../screens/RunFileTypes.dark.jpg`, `../screens/RunFileTypes.light.jpg`; `../screens/RunFileActions.dark.jpg`, `../screens/RunFileActions.light.jpg` |
| Reference markup | `../reference/RunFileArrives.html` (second 11 of the demo) and `RunFileArrives.t6.html`, `.t13.html`, `.t15.html`, `.t17.html`, `.t23.html`; `../reference/RunFileTypes.html` (one sheet per kind); `../reference/RunFileActions.html` (menus, mark-up, states, where it sits, motion, what is kept) |
| Generator | `../source/p-filesheet.mjs` (the sheet, the bar per kind, the sample files), `../source/p-filesheet-script.js` (the demo's timeline), `../source/p-filesheet-build.mjs` (the three boards) |
| Replaces | `src/renderer/src/components/outputs/pane/OutputPane.tsx` (layout and toggle), `pane/PaneBanners.tsx`, `pane/PaneMarksBar.tsx`, `styles/output-pane.css`, `styles/output-marks.css`; the sentence row in `components/TranscriptPanel.tsx:239` |
| Build stream | P16 File sheet (the sheet, card, peek); P8 Files for the viewers and the bar; F5 items A13 and A14; in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![A file open beside the conversation, dark](../screens/RunFileArrives.dark.jpg)

Drawn on 2026-12-12 at the owner's request, after the rest of this package was approved. The owner asked for three
things by name: Word files that look like Word files, a PDF viewer, and controls of its own for each kind of file. The
behaviour changes listed in section 5.3 were shown to the owner and not objected to; they are also rows in
[OPEN-QUESTIONS.md](../OPEN-QUESTIONS.md) so each can still be answered.

## 1. What it replaces

Today a run's file opens in the **output pane** (`docs/design/outputs-viewer.md`): an overlay on the right of the
canvas with a header row of 14 controls (icon, title, kind chip, version, stepper, six mark tools, Larger view, More,
Close), a status sentence, banners, the file, and a marks bar with three more controls. In the conversation the file is
one sentence with two links, "Show" and "Revise" (`components/TranscriptPanel.tsx:259`).

This page replaces the pane's layout, its stylesheets and that sentence. Do not keep the old pane beside the sheet.

**Deleted**

- The pane's header row, status line, banners and marks bar: `pane/OutputPane.tsx` is rebuilt as the sheet;
  `pane/PaneBanners.tsx` and `pane/PaneMarksBar.tsx` go.
- `OutputPaneToggle`, the "Files" button in the canvas toolbar (`components/outputs/pane/OutputPane.tsx:59`, placed at
  `views/LiveRunView.tsx:1445`). The card and the Files tab's count do its job.
- The stepper in the pane ("1 of 5"). The tab strip replaces it.
- The "Show" and "Revise" links of the transcript row. The card opens the file; the ask box asks for a change.
- `styles/output-pane.css` (303 lines) and `styles/output-marks.css` (364 lines), replaced by section 37 of
  `../orgai.css`. `styles/output-ink.css` stays.

**Kept exactly**

- When the sheet opens by itself. Every rule in `lib/outputPane.ts` stays: `decideAutoOpen` (`:100`), a burst is 4 s
  of quiet (`:22`) capped at 20 s, a file older than 60 s is history (`:25`), focus in the sheet within 20 s counts as
  engaged (`:27`), the takeover width of 560 px (`:7`) and `paneWidth` (`:36`). It opens for a live file of the run in
  view, once per burst, never after you closed it until you open a file yourself, never from history, never moving
  focus. The setting "Open new files beside the chat" (`components/settings/AppearanceSection.tsx:241`) stays.
- Where it lives: the overlay slot of the stage (`views/LiveRunView.tsx:1501`). The composer, the dock and the
  decision tray get no style change when it opens.
- Marks and sending: the notes contract, the anchors (text, block, cells, region, ink), "Ask the team" through
  `outputs:revise` with scope `notes`, the confirm before a draft is lost, the refusals and their sentences.
- Every action of the More menu (`components/outputs/OutputActions.tsx:187`), with its test ids.
- The spoken sentence (`components/outputs/useOutputAnnouncements.ts:13`): one per 5 s, "Produced Project plan.
  Opened beside the conversation."
- The Files tab of the dock (`components/outputs/RunOutputs.tsx`): the list of every file. Its row opens the sheet.
- Test ids: `output-pane` (with `data-state`, `data-mode`, `data-auto`, `data-kind`, `data-output-id`),
  `output-pane-title`, `output-pane-close`, `output-pane-expand`, `output-pane-resize`, `output-pane-body`,
  `output-pane-live`, `output-pane-empty`, `mark-tools`, `mark-tool-*`, `mark-draft*`, `marks-tray*`, `mark-row*`,
  `ask-team*`, `output-write-row`, `output-write-show` (now on the card), `output-more`, `output-actions`.

**Test ids that go**: `output-pane-toggle`, `output-pane-toggle-count`, `output-pane-new`, `output-pane-new-show`,
`output-write-revise`. `output-pane-status` moves into the live region and is no longer visible.
`output-pane-stale-show` and `output-pane-stale-stay` move into the version notice's pop-up.

## 2. Layout

The sheet is a layer over the canvas, next to the dock. Classes are in `../orgai.css` section 37.

| Case | Rule |
| --- | --- |
| Stage 560 px or wider | **Beside**: `.og-fsheet` is 45% of the stage, at least 380 px, at most 680 px, 12 px inside the canvas on the top and right, and it stops above the plan strip. Its left edge is the resize handle. Unchanged from today's pane. |
| Stage under 560 px, or **Larger** | **Whole stage**: `.og-fsheet.is-wide` covers the stage. The conversation, the message box and the plan strip stay where they are. Larger used to open a dialog; it now grows the sheet in place and the same button brings it back. |
| The sheet stays shut | **Peek**: `.og-fpeek`, the file card alone, 340 px wide, low on the right of the canvas above the plan strip. |

Never covered: the conversation, the message box, the plan strip, the canvas drawer, a question from the team.

**The canvas makes room.** While the sheet is beside the conversation the chart moves into the free strip and shrinks
to fit it, the minimap is put away (the whole chart is in view) and the drawer wraps into the strip. All of it returns
on close. This happens only when the canvas is at Fit; a view the user set by hand is left alone. The board does it
with `.og-canvas.is-fopen`; the app does it with the canvas viewport (a fit to the free bounds, 260 ms).

The sheet, top to bottom:

| Region | Class | Height | Notes |
| --- | --- | --- | --- |
| Header | `.og-fsheet-h` | 52 px | Kind badge, title, version button, kind and author; then Larger, More, Close. |
| Tab strip | `.og-ftabs` | 38 px | Only when the run has more than one file. |
| The file | `.og-fsheet-b` | fills | The only part that scrolls. One viewer per kind (section 3.3). |
| Bar | `.og-fbar` | 34 px | The kind's own controls (section 3.4). Absent while loading, for a missing file and for a kind with no viewer. |
| Ask box | `.og-fask` | 40 px plus 10 px around | Mark-up switch, the request, the marks count, Send. |

## 3. Elements

### 3.1 The file card

| Element | Classes | Shows (data and where it comes from) | States | Behaviour |
| --- | --- | --- | --- | --- |
| Who line | `.og-item.is-file .og-item-who` | The role, then "new file" or "version N" | | Plain text. |
| Card | `button.og-fcard` | Badge with the file's extension (`ExtBadge`), title, then kind · size · version from `rowMetaLine` (`lib/outputsList.ts:162`) | `is-open` (tinted) while this file is on show; word at the right is "Open" or "Showing" | Opens the sheet on this file. Keeps `data-testid="output-write-show"`. |
| Refused write | as today | The sentence and the warning icon | | No card. |

One card per file and per new version, where the agent made it. The same card, alone, is the peek.

### 3.2 Header and tab strip

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Badge | `.og-ficon` | The extension: DOCX, PDF, XLSX, CSV, PPTX, MD, JSON | | |
| Title | `.og-row-title` | The file's title, one line | | Focus target after a keyboard open (`output-pane-title`). |
| Version | `button.og-fver` | "v2" | pop-up open | Lists every version with who wrote it and when. Picking one swaps the file in place. An older version is read only. |
| Kind and author | `.og-fmeta` | "Word · Implementer" | hidden while a version notice shows | |
| Version notice | `.og-fnew` | "Updated to v2" (green, 2 s) or "v3 arrived" (accent, stays) | | "v3 arrived" opens a pop-up: "Your 2 marks are on version 2. They stay there." with **Show version 3** and **Stay on version 2**. |
| Larger | `.og-btn.is-icon` | | pressed when the sheet covers the stage | Section 2. Keeps `output-pane-expand`. |
| More | `.og-btn.is-icon` + `.og-pop` | Edit, Open in another app, Show in folder, Save as…, Rename…, Copy path, Copy source, Remove from list, Delete file… | | The actions of `OutputActions`, unchanged. |
| Close | `.og-btn.is-icon` | | | Closes and remembers that you closed it (`closedByUser`). |
| File tabs | `.og-ftabs` > `button.og-ftab` | Badge and title of each file of the run, in arrival order | `is-active`; `is-new` (a dot) for one not looked at | Switches the file. A new file never takes the sheet away from what is on show: it gets a tab with a dot. |

### 3.3 The file, by kind

Each kind looks like the app it comes from. Reference: `../reference/RunFileTypes.html`.

| Kind (`OutputKind`) | Class | Looks like | Colours |
| --- | --- | --- | --- |
| `docx` | `.og-fpane.is-page` > `.og-wpage` | Pages on a desk. Under 816 px the page fills the sheet, its margins shrink and the text reflows at its own size; from 816 px (Larger) the page has its real width and margins. Title, headings, lists, tables, images, page footer. | **White paper, dark ink, in both themes** (`--paper`, `--paper-ink`). Today the page is dark in the dark theme (`docs/design/outputs-viewer.md` "Per-kind looks", decision 3). |
| `pdf` | `.og-fpane.is-pdf` > `.og-pdfpage` | The pages as they print, one under the other, scaled to the width. Nothing reflows. | The page's own. |
| `xlsx`, `csv` | `.og-fpane.is-grid` > `table.og-xl` | A grid: column letters and row numbers that stay put, numbers to the right. A CSV's first row is bold. | The app's surfaces, as built (`styles/outputs-sheet.css`). |
| `pptx` | `.og-fpane.is-stage` > `.og-slide` | One slide. All slides behind **Grid**. | The slide's own. |
| `markdown` | `.og-doc` | A page of text at reading width. | The app's. |
| `text`, `json` | `.og-json` | A listing with line numbers. | The app's. |
| `mermaid`, `svg` | `.og-fpane.is-stage` > `.og-flow` | The drawing on a quiet stage. Drag to move. | As today. |
| `image` | `.og-pv-img` | The picture on a checker. | As today. |
| `other` | `.og-fnone` | Badge, title, "Archives open in your file manager." and **Open** | | The sheet never opens by itself for this kind. |

The viewers are the ones the Files tab uses (`components/outputs/DocumentView.tsx`, `SheetView.tsx`, `TextPreview.tsx`,
`SlideViewer.tsx`, `ImagePreview.tsx`, `SvgPreview.tsx`, `MermaidView.tsx`). P8 owns them. What changes in them is
listed in section 5.2.

### 3.4 The bar, by kind

One bar at the foot of the file, like the status bar of the app the file comes from: where you are on the left, how
you look at it on the right. It is the **compact form** of the toolbar [Files](Files.md) gives the same kind, with the
same handlers. What does not fit here stays in the Files tab's full form.

| Kind | Left: where you are | Extras (fold away in mark-up) | Right: view | Mark-up tools |
| --- | --- | --- | --- | --- |
| `docx` | "Page 1 of 3" | Outline, Find | Zoom out, percent, Zoom in, Fit | Highlight, Erase |
| `pdf` | Previous page, "1 of 2", Next page | Pages (thumbnails), Find | Zoom, Fit | Highlight, Draw, Box, Circle, Erase |
| `xlsx` | The workbook's sheets as tabs | Find | Zoom | Highlight, Erase |
| `csv` | "5 rows · 4 columns" | Table or Raw, Find | none | Highlight, Erase |
| `pptx` | Previous slide, "Slide 2 of 8", Next slide | Grid, Notes | Fit | Highlight, Draw, Box, Circle, Erase |
| `markdown` | Read or Source | Outline, Find | none | Highlight, Erase |
| `json` | Tree or Raw | Expand all, Wrap | Copy | Highlight, Erase |
| `text` | "38 lines" | Wrap, Find | Copy | Highlight, Erase |
| `mermaid`, `svg` | Diagram or Source | none | Zoom, Fit | Highlight, Draw, Box, Circle, Erase |
| `image` | none | Size, background (Checker, Dark, Light) | Zoom, Fit | Highlight, Draw, Box, Circle, Erase |
| `other` | no bar | | | none |

In mark-up (`.og-fsheet.is-marking`) the tools take the left end of the bar (`.og-fbar-tools`) and the extras
(`.og-fbar-more`) fold away, so the bar never wraps at 380 px. Tools that do not work on a kind are not shown; today
they are shown disabled.

### 3.5 Ask box and marks

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Mark-up switch | `.og-btn.is-icon` (pen) | | `is-on` | Turns mark-up on and off. Absent for a kind with no viewer. |
| Request | `input` in `.og-fask-in` | Placeholder "Ask for a change"; in mark-up "Say what to change" | | Enter sends. The text is `ask-team-text`. |
| Marks count | `button.og-fask-chip` | "1 mark", "2 marks" | shown when a kept mark is unsent | Opens the marks list (`marks-tray`): each mark with Show and Remove. |
| Send | `.og-btn.is-primary.is-icon` | | loading while it sends | Sends the request and the kept marks to this run (`ask-team`). |
| Sent | `.og-fask.is-sent` > `.og-fask-said` | "Sent. The team answers in the conversation." | 5 s | Your message appears in the conversation with a line under it: the file's badge and "1 mark on Migration guide". |
| Refused | `.og-fask.is-held` | "Answer the team's question first. Your marks are kept." and **Go to the question** | | Nothing is cleared. Other refusals show main's sentence, then "Your marks are kept." |
| A mark on text | `mark.og-fhl` + `.og-fpin` | The marked text and its number | | Highlighter yellow on paper (`--paper-mark`), the warning tint on the app's surfaces. |
| A mark on a drawing | `.og-fbox` + `.og-fpin` | The box, circle or stroke and its number | | A new one asks once: "Add a note (optional)", **Keep mark**, **Discard** (`.og-fnote`). |

### 3.6 The peek

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Peek | `.og-fpeek` | One file card and Dismiss | `is-stack`: "3 new files" and their titles when several arrive within one burst | Shows when a live file arrives and the sheet does not open: you closed it earlier in this conversation, opening by itself is off, or the app has no viewer for the kind. Open opens the sheet (the Files tab for a stack). It leaves after 8 s unless the pointer or focus is on it. |

## 4. Interactions

| Action | Result | Calls | Status |
| --- | --- | --- | --- |
| A live file arrives, sheet shut, not closed by you, setting on, kind has a viewer | The sheet opens on it, no focus change | `decideAutoOpen` returns `open` (`lib/outputPane.ts:100`) | **Exists** |
| A live file arrives while the sheet is open | A tab with a dot; the sheet stays | `strip` or `switch` | **Changed**: `switch` no longer swaps the file, it adds the tab. The "more files arrived" banner goes. |
| A new version of the shown file, no marks | The file swaps in place; "Updated to v2" for 2 s | `follow` | **Changed**: the notice replaces the status sentence. |
| A new version while marks are unsent | "v3 arrived" stays in the header; the file does not move | `stale` | **Changed**: the notice and its pop-up replace the banner. |
| A live file arrives and the sheet does not open | The peek | `count` | **New**. Today only the toolbar count changes. |
| Click a card, a tab, a Files row or the peek | The sheet shows that file; clears `closedByUser` | `openOutputPane(runId, id, { by: 'user' })` | **Exists**, new triggers. |
| Larger | The sheet covers the stage; again to return | sheet state `wide` | **Changed**: was the `OutputViewer` dialog. |
| Close, or Esc in the sheet | Leaves mark-up first if it is on, then closes; focus returns to the card | `closedByUser` | **Exists**; Esc order changed to leave mark-up first. |
| Mark-up switch | Tools appear in the bar; with the keyboard, focus moves to the first tool | | **Changed**: tools were always shown. |
| Select text or cells, drag on a drawing | A mark, kept with a number | `noteAdd` | **Exists** |
| Send | Request and marks go to this run | `outputs:revise`, scope `notes` | **Exists** |
| A control on the bar | Acts at once on the viewer | the viewer's own handler | **Exists** for the controls [Files](Files.md) marks as built; the rest follow that page. |
| Page, Pages, Find, Zoom, Fit on a PDF | | the PDF view | **New**, needs A13. |
| "Page n of N" on a Word file | | | **New**, needs A14 for files without explicit page breaks. |
| Drag the sheet's left edge | Resizes between 320 px and the stage less 120 px; double-click resets | `orgai.outputPane.width` | **Exists** |
| Dismiss on the peek | The peek goes; the card stays in the conversation | | **New** |

## 5. New functionality

### 5.1 Renderer only (P16)

The file card in the conversation, the tab strip, the version notice, the peek, Larger in place, the canvas making
room, mark-up as a mode. No new channel: each reads what the pane reads today.

Rules from `CLAUDE.md` that apply: a title, a file name, a quote from a file and a cell's text are untrusted and are
plain text nodes; the sheet never takes focus from a text field, as a decision card never does; nothing in it starts a
run or spends.

### 5.2 The viewers (P8, with F5)

| Change | Needs |
| --- | --- |
| The bar: one component, two forms. `full` is the toolbar of [Files](Files.md); `compact` is section 3.4, with a slot for the mark-up tools. | Renderer only. |
| Word paper: white page, dark ink, in both themes; marks in highlighter yellow. Six tokens: `--paper`, `--paper-ink`, `--paper-muted`, `--paper-line`, `--paper-heading`, `--paper-mark`, plus `--paper-backdrop` and `--paper-shadow`. They go in `styles/tokens.css` in every theme block with a `tokens.test.ts` entry, under F1's rules. The contrast pairs of `docs/design/outputs-viewer.md` "Per-kind looks" section 0 are measured again on the new paper. | Renderer only. |
| Word type: Word's own default look (Aptos or Calibri for body, the display face and the dark blue for headings, a plain grid table). | Renderer only. The file's own fonts and colours need A14. |
| Word pages: a page ends at an explicit page break today. Page size, margins, orientation, header and footer text, and "Page n of N" for a file with no explicit breaks. | **A14**: main reads the section properties and header and footer parts from the file (`jszip` is already a dependency) and adds them to the `document` preview; runs gain optional `color`, `sizePt` and `font`, as `SlideRun` has. |
| PDF: the app has no PDF reader. `pdf` is not in `OUTPUT_PREVIEW_KINDS` (`src/shared/types.ts:8999`), main refuses to read one (`src/main/outputs/sniff.ts:19`) and notes are refused for it (`src/main/outputs/service.ts:1077`). | **A13**: a `pdf` preview that hands the file's bytes to the renderer within a size cap, a PDF renderer in the renderer drawing pages to canvas, `pdf` added to the preview kinds, and notes allowed on a PDF with the region and ink anchors plus a page number. |

A13 adds a dependency and renders an untrusted file, so it needs the Reviewer. The page content is never turned into
HTML: pages are drawn on canvas, and a text layer, if used, is plain text. The app's content security policy is
`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:`
(`src/renderer/index.html:10`); a worker bundled with the app is allowed by it, script evaluation is not, so the
reader runs with evaluation off. The policy is not changed. Chromium's built-in PDF viewer is not used: it needs
plugins switched on and a frame the navigation guards block.

Until A13 lands a PDF gets the peek and the "no viewer" sheet. Until A14 lands a Word file uses Word's default look
and pages end only at explicit breaks.

### 5.3 Behaviour that changes

1. The canvas makes room (section 2).
2. Larger grows the sheet in place; it no longer opens a dialog.
3. The Files button in the canvas toolbar goes.
4. The card replaces the sentence with "Show" and "Revise".
5. The peek is a new cue when the sheet stays shut.
6. A Word page is white in the dark theme.
7. A second file adds a tab; it never swaps the file on show, even at the start of a new burst.

## 6. Copy

| Where | Text |
| --- | --- |
| Who line | "Implementer · new file", "Implementer · version 2" |
| Card | "Migration guide" / "Word · 3 pages · v2"; at the right "Open" or "Showing" |
| Version notice | "Updated to v2"; "v3 arrived" |
| Version pop-up | "Versions"; "An older version opens read only." |
| Notice pop-up | "Version 3 arrived"; "Your 2 marks are on version 2. They stay there."; **Show version 3**; **Stay on version 2** |
| Header buttons | "Larger", "More", "Close" (tooltip "Close (Esc)") |
| More | "Edit", "Open in another app", "Show in folder", "Save as…", "Rename…", "Copy path", "Copy source", "Remove from list", "Delete file…" |
| Bar | "Page 1 of 3", "1 of 2", "Slide 2 of 8", "5 rows · 4 columns", "Outline", "Pages", "Grid", "Notes", "Fit", "Read", "Source", "Table", "Raw", "Tree", "Expand all", "Wrap", "Copy" |
| Tools | "Highlight", "Draw", "Box", "Circle", "Erase" |
| Ask box | "Ask for a change"; in mark-up "Say what to change"; "1 mark"; "Send to the team" |
| Sent | "Sent. The team answers in the conversation." |
| Refused | "Answer the team's question first. Your marks are kept."; **Go to the question** |
| New mark | "Add a note (optional)"; **Keep mark**; **Discard** |
| No viewer | "Archives open in your file manager."; "PDF files open in your PDF app." (until A13); **Open** |
| Missing | "This file is missing"; "It was moved or deleted outside OrgAI."; **Remove from list**; ask box "Ask the team to make it again" |
| Peek | the card; "3 new files" with the titles; "Dismiss" |
| Spoken | as today (`lib/outputPane.ts:135`): "Opened beside the conversation. Press Tab from the canvas to reach it, or choose Files." |

Differs from the code today: "Larger" was "Larger view"; "Open in another app" was "Open"; "Delete file…" was
"Delete…"; the refusal sentence was "The team is waiting for your answer to a question first. Your marks are kept.";
"Sent. The team answers in the conversation." was "Sent to the team. They will answer in this conversation." Where a
board shortened a string the code's words win unless the owner says otherwise ([OPEN-QUESTIONS.md](../OPEN-QUESTIONS.md)).

## 7. Motion

| Moment | What moves | Recipe |
| --- | --- | --- |
| The sheet arrives | Slides 16 px in from the conversation side and fades in; the file inside fades in with a 4 px rise | 260 ms, ease-out; `motion-view` for the file |
| The canvas makes room | The chart glides into the free strip and shrinks to fit, with the sheet | 260 ms, ease-out, transform only |
| The card | Arrives like every line of the conversation; tints while its file is on show | `og-in` 160 ms; tint 100 ms |
| Close | Out the way it came | 100 ms, ease-in |
| Another file or version | The file cross-fades with a 4 px rise; the header text and the bar swap at once | `motion-view` |
| A new tab, a version notice, a mark's number, the marks count | Pop from 96% | `motion-pop` |
| Mark-up tools | Rise 4 px into the left end of the bar; the extras fold away at once | `motion-rise` 160 ms |
| The peek | Rises 8 px; leaves by fading | 260 ms in, 100 ms out |
| Larger | The width snaps; the file fades in. Nothing tweens its size | `motion-fade` |
| Pages, slides, zoom | Nothing | instant |

Under reduced motion every move is off and things appear in place; loading shows a still placeholder. Layout never
animates: the sheet moves with `transform` and `opacity` only.

## 8. Accessibility

- The sheet is a `region` labelled by its title. Opening by itself never moves focus and never scrolls the
  conversation; it is said once through the frame's polite announcer.
- Tab order inside: Version, Larger, More, Close, the file tabs, the file (one stop), the bar (tools first when in
  mark-up), the mark-up switch, the request, the marks count, Send.
- The bar is a `toolbar`; the tools are a `group` named "Mark-up tools", each with a name and `aria-pressed`.
- Turning mark-up on from the keyboard moves focus to the first tool. Esc leaves mark-up, then closes the sheet, and
  focus returns to the card that opened it, else to the Files tab.
- Every pointer mark keeps its keyboard path and every mark is in the marks list, as today.
- The version notice and "Sent" are `status`. The peek is `status`; its time-out stops while the pointer or focus is
  on it.
- White paper: text on `--paper` is 15:1; the yellow mark keeps dark ink above 12:1. Measure the app's own pairs again.
- The reference markup carries the roles and labels above.

## 9. Tests

- `e2e/outputs-pane.mjs` drives the pane today. It is run by hand, not in the free chain
  (`scripts/e2e-select.mjs:50`). It changes most: the toggle, the banners and the status line go; the tabs, the
  notice, the peek and the card arrive. Keep its checks on focus (no move on open), on the composer not reflowing and
  on `closedByUser`.
- `e2e/outputs-notes.mjs` uses `mark-tool-*` and `output-pane`; the tools now need mark-up switched on first.
- `e2e/outputs.mjs` uses `output-write-row` and `output-write-show`; `output-write-revise` goes.
- `lib/outputPane.test.ts` keeps passing unchanged, except the `switch` case (section 4).
- New unit tests: the kind table (which bar and which tools per kind), the tab order (arrival order, the dot), the
  peek's rules (when it shows, the stack, the time-out).
- A13 and A14 land with unit tests on fixture files, as the other previews do; a PDF fixture goes beside the others.

## 10. Done when

- A file a run makes shows as a card in the conversation and opens beside it by today's rules, measured: no focus
  move, no change to the composer's box.
- The sheet matches `../screens/RunFileArrives.dark.jpg` and its states at 1440 px, in dark and light, and holds at
  1024x640 (whole stage) and 1600x1000.
- Every kind in section 3.3 looks as `../screens/RunFileTypes.dark.jpg` shows, and has the bar of section 3.4.
- Every action of the old pane and its menu is reachable; nothing from `output-pane.css` or `output-marks.css` remains.
- Mark-up works from the keyboard on every kind that has tools.
- With reduced motion on, the sheet, the tools and the peek appear in place.
- A PDF opens in the sheet (after A13); before it, a PDF gets the peek.

## 11. Not designed or not verified

- **Not checked in the app.** The boards were checked in a local player at 1440x920, 1024x640 and 1600x1000, dark and
  light. They were not checked on the design canvas itself, and nothing here was built.
- **PDF**: which reader, its size and its licence are not chosen. That a bundled worker runs under the app's policy
  is read from the policy, not tried. Selecting text in a PDF to highlight it is not designed; marks on a PDF are
  areas and ink.
- **Word**: how close the page gets to the file depends on A14. Tracked changes, columns and footnotes are not shown
  today and are not designed here. Page breaks that Word computes (no explicit break in the file) are not known to
  the app; a file made by an agent has only explicit breaks.
- **The Files tab's viewer** keeps its toolbar above the file ([Files](Files.md)); the sheet has the bar below it.
  Whether the Files tab should move its bar below too is an open question.
- **The canvas making room** on Pocket Office and Factory Floor is not designed: those scenes are not resized, the
  sheet covers their right part as the pane does today.
- **Many files**: more than about six tabs scroll sideways. A menu for the overflow is not designed.
- **The marks list** opened from the count is not drawn; it is today's `MarksTray` in a pop-up.
- Line references were read at `c00d3938` on `dev`.
