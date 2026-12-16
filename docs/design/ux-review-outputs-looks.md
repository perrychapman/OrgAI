# UX review: output pane and Files tab, per-kind looks (2026-12-10)

Reviewer: UX Researcher. Build: `5ed1701d` plus `npm run build` in this worktree. Ran the built app with `ORGAI_MOCK=1`, a throwaway data dir per run, a work run started with `[mock:outputs-all] Make the outputs` (12 files: 4 diagrams, SVG, JSON, CSV, deck, PNG, Markdown, XLSX, DOCX). Windows 1100x720 and 1600x1000, dark and light, mouse first, then a keyboard pass at 1100x720 light. Spec compared with: `docs/design/outputs-viewer.md`, last section "Per-kind looks, structure and resizing (2026-12-10)".

Shots: `e2e/shots/outputs-looks/walk/` (`pane-<kind>-<width>-<theme>.png`, `files-<kind>-<width>-<theme>.png`, kinds `md docx xlsx csv json svg slides diagram image`, widths `1100 1600`, themes `dark light`; 72 files). Resize and keyboard shots: `pane-grip-focus-1100-light.png`, `pane-md-resized-wider-1100-light.png`, `pane-md-end-1100-light.png`, `pane-md-dragged-1100-light.png`, `pane-md-narrowest-1100-light.png`, `pane-xlsx-keyboard-1100-light.png`. A run still waiting on an approval card: `pending-decision/`. Walk scripts and logs: `e2e/shots/ux/outputs-looks/` (gitignored).

## Verdict: MOSTLY WORKS, with one layout problem that shows up in normal use

Each kind now looks like its own thing. Markdown is a heading and a reading column, JSON is a code viewer with line numbers, DOCX is a paper page on a backdrop (white in light, dark paper in dark), XLSX and CSV are a grid with letters, row numbers and sheet tabs under it. The grip, the keyboard resize and the double-click reset all work. The Files tab detail is roomier and clearer than the pane. What is left is mostly the pane being short: when a decision card is open, and even when it is not, the chrome above the document takes a large share of a small pane.

## Findings

### Medium

**M1. A pending decision shrinks the pane so the document is barely visible.**
Shots: `pending-decision/pane-md-1100-dark.png`, `pending-decision/pane-xlsx-1100-light.png`, `pending-decision/pane-docx-1600-light.png`.
Steps: start `[mock:outputs-all] Make the outputs`, do not answer the permission card, let the pane auto-open.
Saw: at 1100x720 the pane is 380 x 334 px (vs 586 tall once the card is answered). The preview box is 200 px tall and about 130 px of it is document: Markdown shows the heading and one line, DOCX shows only the page title, the sheet shows three rows. At 1600x1000 it is 488 px tall (vs 866).
Why it matters: outputs usually arrive while the run still waits on someone, so this is the first view a user gets.
Fix: let the pane keep a minimum document height (say 280 px) and give the decision card the squeeze instead, or collapse the toolbar to one row while the card is open. A short notice would also help: "Answer the decision below to see more of this file, or open it larger." with the Expand button next to it.

**M2. Chrome above the document takes 35 to 45 percent of the pane.**
Shots: `pane-md-1100-light.png`, `pane-slides-1100-light.png`, `pane-diagram-1100-dark.png`, `pane-md-1600-dark.png`.
At the default 380 px pane (1100x720, 586 px tall) the header (title, a three-line meta block with size, path, agent, run link and date), the tab row, the stepper and tool row, and the Rendered/Source row use about 215 px before the document starts. For slides and diagrams the Expand button wraps to a third row in the toolbar (the 1100 slides and diagram shots, also md and docx at 1600 where the pane is 443 px). At 534 px (after a drag, `pane-md-dragged-1100-light.png`) everything fits one row and the page reads much better.
Fix: keep the toolbar on one row by hiding the stepper text ("4 of 12") below about 420 px, or by moving mark tools into the existing "..." menu at that width; move the file path out of the header line (see L3). Recommended default pane width: 440 px at 1100 wide, or keep 380 and fold the tool row.

**M3. The "n of 12" counter disagrees between the pane and the Files tab.**
Shots: `pane-docx-1100-light.png` ("1 of 12") and `files-docx-1600-light.png` ("12 of 12"); Markdown is "4 of 12" in the pane and "9 of 12" in the Files tab.
Steps: show the Project plan file from the run's Files list, then open it from the project Files tab.
Saw: the same file has two positions. The pane steps through the run's list order; the Files tab is "Newest first". A user who steps with the arrows in one place and then the other sees the order flip.
Fix: use one order in both places (newest first), or drop the number in the pane and say "Next file" / "Previous file" only. Recommended copy for the pane label: "File 4 of 12 in this run".

**M4. The grid has no cell navigation.**
Shot: `pane-xlsx-keyboard-1100-light.png`.
Steps: show Budget.xlsx, Tab to the grid. Tab order is: Close, run link, Preview tab, Previous, Next, Edit in Excel, Add note, one mark tool, Expand, More, "Budget cells" region, sheet tabs, Marks, then out of the pane.
Saw: the grid is a single focusable scroll region named "Budget cells". Arrow keys only scroll it; the focus never moves into a cell, no cell is announced and sheet tab arrows work (Budget/Notes, selection moves). So a keyboard user can scroll the sheet but cannot read it cell by cell or select a cell for a mark. I did not test with a screen reader, so I do not know whether the table text is read when the region is entered.
Fix: either make it a real grid (roving tab stop, arrows move one cell, announce "B3, Build, 3,400.00"), or say what it is for: a label "Budget, 5 rows, 2 columns. Scroll with the arrow keys." and keep the text available through a table role.

### Low

**L1. Expand button emphasis changes between kinds.** In `pane-slides-1100-light.png` and `pane-diagram-1100-dark.png` the Expand button is a filled purple square; in the Markdown, DOCX, CSV and JSON shots it is outlined. I could not tell whether this is hover or focus carried over from a click (my mouse was in the list), so I do not call it a bug. Check that one style is used at rest.

**L2. Files tab thumbnails do not follow the per-kind looks.** `files-md-1600-dark.png`, `files-docx-1600-light.png`: the Word thumbnail is plain small text, the Markdown one shows raw `# Summary`, JSON and CSV show raw text on a faint panel (low contrast in light). Excel and deck thumbnails do look right. Fix: render the Word thumbnail as a mini page (paper on a backdrop) and the Markdown one as a heading and two lines.

**L3. Meta line in the pane header is long.** `Markdown · 162 bytes · outputs/Summary.md · Orchestrator · R1 · 10 Dec 2026` wraps to three lines at 380 px, and the path is a mock path the user did not ask for. Fix: show `Markdown · 162 bytes · R1 · 10 Dec 2026` and put the path in a tooltip on the title and in More > Copy path.

**L4. CSV formulas show as text with no note.** `files-csv-1600-light.png`: Total shows `=SUM(C2:C6)`. The XLSX view has "Formulas show as text, not calculated." (`pane-xlsx-1600-light.png`); the CSV view says nothing. Fix: same note, or "Formulas are not calculated in a CSV preview."

**L5. The pane covers the org chart rather than sharing the stage.** At the default width it hides the right half of the chart; at its maximum (632 px at 1100 wide, End key) it hides nearly all of it, including agent cards. This is the specified overlay and it is reversible, so I rate it Low. A user who wants both can use the Files tab or the dock.

**L6. The grip is easy to miss at rest.** `pane-grip-focus-1100-light.png`: an 8 px strip with a faint mark that only appears at the middle of the left edge. The label ("Resize the file pane") is good, but nothing on screen says it can be dragged. Fix: show the grip dots at 60 percent opacity at rest the first time the pane opens, or add a title "Drag to resize, double-click to reset".

## What worked (observed)

- Resize by pointer: pane 380 px, drag left 150 px gave 534 px, double-click reset to 380 and removed the saved width (`localStorage orgai.outputPane.width`), dragging right stopped at 320 px (minimum).
- Resize by keyboard: the grip is a `separator`, label "Resize the file pane", min 320, max 632 at 1100 wide. Five ArrowLeft presses gave 460, Home 320, End 632, Enter 380 and cleared the saved width. Nothing overflowed horizontally in `pane-md-end-1100-light.png` or `pane-md-narrowest-1100-light.png`.
- Markdown reads as a column at a wide pane, the table style matches the page; DOCX in dark theme uses a dark page and in light a white page with a "Simplified preview. Open the file for the exact layout." notice (honest and useful); JSON has line numbers; sheet has sticky letters and row numbers and sheet tabs below, plus the "Formulas show as text" note.
- Files tab: the detail panel stayed open at 1100x720 (498 px wide) and 1600x1000 (528 px), all kinds had the expected look (`data-look` diagram, svg, code, sheet, slides, image, markdown, page).
- The focus ring is a visible 2 px solid outline on every pane control I tabbed to; focus is not pulled into the pane when it opens.
- Dark and light both read well; no text clipped in either theme at either size, apart from the items above.

## Not driven

- 1024x640 (not in this brief); takeover mode of the pane (narrow stage) and the Files tab detail collapsing to a rail at small sizes.
- Pointer drawing and highlighting, the Versions and Notes tabs, Edit and Revise flows, the "Larger view" dialog (covered by `e2e/outputs*.mjs`, not walked by me).
- Esc inside the pane (my Esc was sent with focus on the Files list, where it did nothing; the pane stayed open).
- Screen readers; I report names and roles from the page, not speech.
- Real Word and Excel files made by an agent: the mock writes simple documents, so wide tables, many sheets, long sheets, merged cells, images in DOCX and very long Markdown were not seen.
- The Files tab at the List view (the default in this build is Grid; I walked Grid only).
- Mouse drag of the Files split (`side-panel-resize`) and its keyboard keys; I confirmed only that the detail panel is present at both sizes.
