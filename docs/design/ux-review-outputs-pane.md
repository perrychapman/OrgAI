# UX review: output pane beside the chat

Reviewer: UX Researcher. Build: `2af68fe6` (worktree build, `npm run build`).
How it ran: built Electron app, `ORGAI_MOCK=1`, throwaway data dir, driven with Playwright on `e2e/lib.mjs` (walk harness in `e2e/shots/ux/outputs-pane/`). Window content sizes 1024x640 and 1600x1000, dark and light, mouse first, then one keyboard-only pass at 1024x640 (dark). Outputs came from `[mock:outputs]`, `[mock:outputs-all]` and custom `ORGAI_MOCK_SCRIPT` files (slow arrivals, a registered PDF, a unique file for the reduced-motion check). No tokens spent.
Compared with: `docs/design/outputs-viewer.md` (spec and "Implementation notes").
Screenshots: `e2e/shots/ux/outputs-pane/` (gitignored). Names are given per finding.

## Verdict

**The owner's request is met in the common case, with one serious gap at the smallest window.** A file produced in a live run opens a pane beside the chat at once (about 300 ms slide, no focus move, composer untouched), the owner can highlight text, cells, slide and SVG areas and draw on SVG/slides, keep marks with or without a comment, press "Ask the team", and the run answers with a new version that the pane follows. At 1600x1000 this works well and reads clearly. At 1024x640 it is fine until a decision card is open or a mark is being confirmed. Then the lower part of the pane (the mark card, the Marks list, "Ask the team") is pushed under the decision tray or the drawing is squeezed to about 50 px. A decision card open is the normal state of a work run (the mock raises one in every run), so the owner will hit this often.

Second theme: what the owner sees in the transcript after "Ask the team" is a long block of internal agent instructions posted as their own message (M1).

Compared with the spec, the as-built notes are mostly accurate. Things that differ from them are marked "differs from notes" below.

## Findings

### High

**H1. At 1024x640 with a decision card open, the marks bar, the mark card and "Ask the team" are not reachable.**
New with this change. Size/theme: 1024x640, dark and light (`03-light-1024-permission.png`, `05-dark-1024-perm-scrolled.png`, `07-dark-1024-after-enter.png`, `08-light-1024-marks-expanded.png`).
Steps: start a run with `[mock:outputs]` as the prompt. The pane opens on "Project plan". A permission card ("Edit example.ts") is open in the tray. Choose Highlight, drag across a sentence in the document.
Saw: the pane is 380x334 (stage 688x334, tray 186 px). The preview shows about 96 px. The marks bar is at y=446 with height 0 and everything in it (Marks toggle, "Keep mark" at y=563..589, comment field, "Ask the team") lies below the pane's bottom edge (454) and under the tray. `elementFromPoint` on the Marks toggle returns `.frame-tray`. Scrolling the pane body to the end (scrollTop max 17) does not bring it into view. The mark was created (draft exists) but "Keep mark" cannot be seen or clicked. Tab reaches the hidden controls and the focus ring is invisible.
Expected: the marks bar stays visible and sticky inside the pane (as the notes say, 1.3), or the pane tells the user to answer the question first.
Why it matters: the user sees a mark appear and no way to keep or send it. The only way out is to answer the card, and nothing says so.
Fix, copy: when a decision is open and the pane is under about 400 px tall, show a one-line strip at the bottom of the pane: "A question is waiting. Answer it to keep or send marks." with a "Go to the question" button (reuse `ask-team-goto`). Keep the marks bar pinned inside the pane box instead of overflowing it.
At 1600x1000 with the same card the pane is 443x502 and the bar fits (checked with a draft, a kept mark and the Marks list open: Ask the team at y=579..614, pane bottom 622).

**H2. At 1024x640 a mark card or a drawing change squeezes the thing being marked to almost nothing.**
New. Size/theme: 1024x640, dark (`24-dark1024-hl-while-draft.png`, `25-dark1024-box-draft.png`, `28-dark1024-expanded-3.png`, `50-dark1024-slide-highlight.png`); same at takeover width with the sidebar open.
Steps: open an SVG (or a deck) in the pane with no decision open. Choose Draw (or Highlight), drag once.
Saw: the draft card ("Pen drawing at top", Comment field, Discard / Keep mark) takes about 150 px. The drawing viewport shrinks from 286 px to about 100 px on an SVG, the SVG refits (350% to 284%), and the stroke is mostly cut off. With a box draft it shows about 50 px of image under a hint box. On a slide the highlighted title is entirely below the card; only the top 100 px of the slide shows. With three kept marks, the draft card open and the Marks list expanded, the list is 0 px high: the toggle shows "expanded" and no rows appear (rect `[377,590,355,0]`).
Expected: you can still see the mark you are confirming. The notes say the preview gives way first with a floor of 96 px and the marks list scrolls.
Fix: let the draft card float over the lower part of the preview as a compact bar (one line: description, Comment field, Discard, Keep mark), and collapse the "Add a request" row until there is no draft. Keep the Marks list at least two rows high or hide the toggle while a draft is open.

### Medium

**M1. "Ask the team" posts a long block of internal instructions into the transcript as the user's message.**
Pre-existing mechanism (the revise request), newly easy to reach. Size/theme: 1600x1000, dark (`10-after-ask-0.png`, `10-after-ask-5s.png`).
Steps: keep two marks on "Project plan", type "Please tighten the wording" in "Add a request", press "Ask the team".
Saw: the pane says "Sent to the team. They will answer in this conversation." The transcript then shows a purple user bubble beginning with `Scope: the notes the user selected. Notes (3): Note 1 (version 1, 1 pen stroke the user drew from 23% to 68% across ... )`, `(OrgAI: the user marked this part without a comment. The user wrote (request rev_...))`, then "How to do it: 1. Call read_output with action "read" ... 4. Never delete or move outputs. ...". The user's own words are buried in the middle. A first-time user reads it as "something went wrong" or as a prompt they did not write.
Expected: the user sees what they sent in plain words, for example "Asked the team about 2 marks on Project plan: 'Please tighten the wording'", with the instructions collapsed behind "Show details".
Fix, copy: bubble heading "You asked the team about Project plan (2 marks)"; body is the request text only; "Show what was sent to the team" disclosure holds the rest.

**M2. A drag with Highlight on a sheet makes no mark and says nothing.**
New. Size/theme: 1600x1000, light (`48-light1600-xlsx-highlight.png`).
Steps: open the Budget workbook, choose Highlight, drag the mouse from "Design" down to "Build".
Saw: a native text selection across unrelated cells ("Design", "1,200.00", row header "3", "Build"); no draft. The only message is spoken: "Highlight on. Select cells, then Enter to mark them." After pressing Enter the selection still makes no mark. A single click does create "Cell B2 on Budget", and Shift+Arrow then Enter makes "Cells B2:B3 on Budget".
Expected: a drag across cells selects a range, as with text and slides.
Fix: map a drag to a cell range, and suppress the native text selection while Highlight is on a sheet. Until then, put the working gesture on screen: "Click a cell, or click then Shift+Arrow to extend, then Enter."

**M3. Auto-switch replaces the file you are looking at after 4 s of quiet.**
New, as specified. Size/theme: 1600x1000, dark (`13-typing-pane.png`).
Steps: a run produces "Field notes" (pane opens on it), then "Cost table" 5 s later.
Saw: the pane opened on Field notes and 5 s later changed to Cost table ("Opened beside the conversation." again, position "1 of 2"). The first file is gone from view unless the user steps back. A user who is reading, but has not clicked or marked, is not counted as engaged.
Fix: treat pointer hover or scroll inside the pane in the last 30 s as engaged, or keep the current file and use the "N more files" strip for every later arrival.

**M4. The "N of M" numbers run backwards from the "more files" strip.**
New. Size/theme: both (`02-after-typing.png`, `20-r3-1024.png`).
Saw: the first file made opens as "5 of 5" (or "9 of 9") with a strip "4 more files arrived". The newest is 1, so the arrows are labelled the wrong way round: Previous (`<`) goes towards 1 (newer), Next (`>`) towards older. At "9 of 9" Next is disabled and "Show" in the strip jumps to the newest.
Expected: oldest is 1, newest is last, or the strip says "4 newer files".
Fix: number oldest-first, or word it "File 5 of 5, oldest". Copy for the strip: "4 newer files arrived".

**M5. With a decision card open at 1600x1000 the pane has about 200 px of content and the refusal text takes most of it.**
New. 1600x1000, dark (`09-dark-1600-refused.png`).
Steps: with the permission card open and two marks kept, press "Ask the team".
Saw: the refusal ("The team is waiting for your answer to a question first. Your marks are kept.") is correct and the marks and request text stay. But the bar grows to 4 rows and the document preview drops to one visible line. "Go to the question" is a small plain link at the end of the sentence; focus lands on "Allow once" when used (good).
Fix: show "Go to the question" as a normal secondary button on its own line; put the sentence above the Ask the team button, not under it, so the preview does not jump.

**M6. A pending draft is neither sent nor mentioned when "Ask the team" is pressed.**
New. 1024x640, dark (`30-after-ask-draft.png`).
Steps: three kept marks and a new unkept circle draft. Press "Ask the team".
Saw: the three kept marks went; the circle draft stayed, now shown on version 2 of the drawing (the pane follows the new version because it is the answer to this window's request). The draft was made on version 1 geometry. Nothing said the draft was left out.
Fix, copy: if a draft exists when sending, ask first: "You have a mark you have not kept. Keep it and send, send without it, or cancel." If the pane follows to a new version, drop the draft with "Mark discarded. It was on version 1."

**M7. Closing the pane with the mouse can drop focus to the top of the page.**
New. 1024x640, dark.
Steps: auto-opened pane on R3, discard a draft, click Close.
Saw: `document.activeElement` is the "Skip to content" link (first tab stop on the page). The first Close of the walk (R2, auto-opened) returned focus to the "Files" toggle, as specified, so this depends on how it was opened. Keyboard Esc returned focus to the toggle every time.
Expected: focus returns to the Files toggle (spec 6.4).
Not enough steps to pin the cause (a discarded draft before Close is the only difference seen).

**M8. The first-time user has no cue that the Highlight tool will not draw on text or sheets until they select first.**
New. 1024x640, dark.
Saw: tool strip is six icons with no labels. Draw, Erase, Box, Circle are dimmed on documents and sheets; the reason is only in a screen-reader line (`mark-tool-reason`) and a tooltip. A mouse user who clicks a dimmed tool gets no visible response.
Fix, copy: show the reason as a small caption under the strip when a dimmed tool is hovered or clicked: "Drawing works on slides, images, diagrams and SVG. Select text to highlight it."

### Low

- **L1. Larger view looks like a seventh, selected tool.** On slides and diagrams the "Larger view" button is a filled accent button next to Circle (`22-dark1024-01-pptx.png`, `42-light1600-06-pptx.png`). On other kinds it is outlined. Make it outlined and separate it from the strip with a divider.
- **L2. Tool choice persists with no visible hint when switching files.** Highlight stays on when stepping from a document to an SVG, then to a sheet (observed throughout). Reset to Select on file change or show the active tool name next to the strip: "Highlight on".
- **L3. Esc 1 returns to Select without telling you.** The live region was empty after the first Esc (`cmd-32`). The notes say "Select on." should be spoken.
- **L4. Highlighter and Draw while a draft exists are refused with no visible message.** On an SVG with a pen draft, clicking Highlight did nothing (Draw stayed pressed; the live text stayed "Draw on"). Visible text suggestion: "Keep or discard the current mark first."
- **L5. The drawing hint overlay covers the artwork.** "Drag to move. Ctrl + scroll or pinch to zoom. Arrow keys move, plus and minus zoom, 0 fits." sits on top of the first 40 px of the image whenever a tool is on (`24-dark1024-hl-while-draft.png`, `47-light1600-image-highlight.png`). Move it below the viewport or make it dismissable.
- **L6. PDF in the pane says "No marks yet. Choose a tool, then mark the file." with no tools shown** (`45-pdf-pane`). Replace with "This file cannot be marked here."
- **L7. Duplicate "No marks yet." text.** With no marks the summary line and the empty line both say it (`10-after-ask-5s.png`: "Marks (0) No marks yet..." and "No marks yet." below).
- **L8. Three names for the same list at the top of a run.** Toolbar toggle "Files" (with "2 new"), the chip "5 files", and the side tab "Files 5". The toggle and the chip do different things (pane vs list). Consider "Open file" or "Latest file" for the toggle.
- **L9. Stale banner text.** In R1 the pane for "Project plan" showed "v4 of 4" under a banner "Orchestrator made version 2. Compare with version 1" (`46-light1600-*`). It reads as out of date. Pre-existing banner, newly very visible.
- **L10. Setting is below the fold.** "Open new files beside the chat" is the last row of "Panels and text" in Settings > Appearance, about 960 px down at 1024x640. Found by opening Appearance and scrolling; no search entry tested. On a first look it is easy to miss. The label and helper text are clear.
- **L11. Rows in the Files tab have no visible "Show".** The whole row is the button; the word "Show" is hidden and only the "..." menu is drawn (`18-files-tab.png`). A hover state was not looked at closely.
- **L12. Position count changed unprompted.** R3 showed "9 of 9" while it ran, then "7 of 7" later with Project plan and Budget gone from the stepper. Cause not found; I could not tell whether those two were R1 outputs listed under R3 while the run was live.

## What worked (for the owner's four questions)

1. **File arrives while typing (1600x1000, dark).** Pass. Sampled every animation frame while a file arrived: composer rect (1230,899,358x48), scrollTop 0, caret 51 of 54 characters and focus on the textarea were identical before, during and after (`opening` at 2665 ms, `open` at 2967 ms). No shift of the dock or composer.
2. **Several files together.** The pane stays on the first and shows "4 more files arrived" with a Show button (`02-after-typing.png`). The strip is understandable on its own; the numbering is not (M4). A PDF arriving does not open the pane and raises "1 new" on the toggle; the next previewable file then opens it.
3. **Close and reopen.** After Close, focus went to the Files toggle (once, see M7). Reopening worked from the toggle (shows the last file shown), the transcript "Show" link, the header "N files" chip and a Files row "Show"; each opened the pane and left focus on the button used. The toggle shows "Files, 2 new" when the setting is off or after a user close. Closing then a revision arriving did not reopen the pane in this walk (the mock's revise did not produce a version for R2 with my custom script, so "arrival after close" was seen only through the setting-off run).
4. **Kinds.** Readable at 1024x640 in the pane (380 px beside, 512 px as takeover with the sidebar open): Word (headings, list, table), Excel (columns A:B, formulas as text), deck (slide at 345 px wide, title legible), SVG, diagram (renders at 60% for the 80-node map; hint "Zoom in to read"), Markdown, CSV, JSON, PDF ("OrgAI cannot show PDFs yet. Open the file in your PDF app." plus an Open button). Dock hidden: pane 436 px, preview 401x275. Dock rail: see below.
5. **Mark-up.** Text highlight (docx), cell highlight (sheet, by click and Shift+Arrow only, M2), slide highlight (`Slide 1, highlight at top left`), SVG pen, box, circle; erase (drag across a draft stroke discards the whole draft, says "Mark discarded." in the live region only); marks with and without comments ("No comment" shows for none); Marks list rows with Show / Remove; kept marks show a numbered pin; sent marks show "Sent to the team". "Ask the team about 2 marks" is the accessible name. What is sent and to whom is partly clear: "2 marks ready to send." and "Sent to the team. They will answer in this conversation." do not name the recipient or the file (M1 shows the rest).
6. **Decision open.** At 1600x1000 every pane control stays clickable, including "Ask the team" with three marks and the Marks list open. At 1024x640 it fails (H1).
7. **New version.** Following the version after my own request worked ("Updated to version 2."). A refused send ("The team is waiting for your answer to a question first. Your marks are kept.") kept marks and request text, button stayed enabled, "Go to the question" focused "Allow once". The unprompted-version stale banner was not reachable (see Not driven).
8. **Setting.** Found in Settings > Appearance > Panels and text. Off: a `[mock:outputs]` run opened no pane; the toggle read "Files, 2 new"; the announcement read "Produced Budget. New decision: Edit example.ts". Turned back on, auto-open resumed.
9. **Reduced motion.** With Reduce motion on, the first sampled frame already has `data-state=open`, transform `none`, opacity 1, transition 1e-05 s; on Close the node is gone within 3 frames. With motion on, the pane takes about 300 ms to reach `open` and the composer did not move (item 1).
10. **Keyboard (1024x640, dark).** Enter on the Files toggle moves focus to the pane heading (ring 2 px). Tab order: Close, run link, version banner buttons, Preview tab, Previous, Next, Edit, tool strip (one stop), Larger view, More, zoom, drawing viewport, Marks toggle, then the composer. Arrows moved among tools; Space chose Draw ("Draw on. Drag on the drawing, or press Enter to place an area."). In the viewport, Enter placed an area, Shift+arrows resized, Enter confirmed ("Area marked. Keep it or discard it.") and focus went to the comment field; typed, Tab went to Discard then Keep mark; Enter kept it ("Mark kept.", focus back to the drawing). Esc 1: back to Select; Esc 2: pane closed, focus on the Files toggle. Works. Cost: five Tab presses from the tool strip to reach the drawing (L-level, not filed). The composer's focus ring was not visible in the sample (`ring=NONE`; it may use a wrapper style, not checked further).

## Measurements

| Size | Dock | Sidebar | Stage | Pane | Mode | Preview height (no card / with card) |
| --- | --- | --- | --- | --- | --- | --- |
| 1600x1000 | open | open | 985x502 (card open) | 443x502 | beside | 213 (card open) |
| 1600x1000 | open | open | 985x880 (no card) | 443x880 | beside | 525 to 662 |
| 1024x640 | open | rail (56) | 688x334 (card) / 688x520 | 380x334 / 380x520 | beside | 96 (card), 200 to 286 (no card) |
| 1024x640 | hidden | rail | 968x520 | 436x520 | beside | 275 |
| 1024x640 | open | full (232) | 512x520 | 512x520 | takeover | 275 |

Differs from notes: the spec estimated takeover at 1024x640 with the dock open. In practice the sidebar collapses to a 56 px rail at that width, so the pane is "beside" (380 px); takeover appears only when the sidebar is open.

## Not driven

- Dock **rail** state (run body under 900 px): the app would not go below 968 px of run body at 1024 wide with the sidebar open or collapsed, so I never saw the rail.
- **Stale-version banner** (`output-pane-stale`): the mock cannot write a new version of an output from outside the chain, and a version answering this window's own revise is always followed, so the "Version 3 arrived. Your marks are on version 2." banner never showed. I only saw the follow case.
- **Image ink and erase on a real image**: the mock's PNG is 1x1 pixel, shown at 100% as one dot; drags missed it. I used the SVG for pen, highlighter, box, circle and erase.
- **Pen contrast** on arbitrary art was only looked at by eye on the mock SVG (purple pen over a blue square, dark and light) and the pale yellow highlighter on a white slide. No ratios measured.
- Screen-reader speech, touch and pen input, macOS and Linux, 320 px reflow and browser zoom.
- Arrival of a new file **after** Close in the same chain (the custom revise script did not produce one); only the setting-off path showed the "N new" count.
- The "N more files" strip's Show button was not clicked (only read); it was not visible by the time I looked at it again.
- Long titles, hidden characters and markup in titles (e2e covers this per the notes).
- Pocket Office and Factory Floor as the stage (open question 10).
- One circle drag started inside a kept box produced no draft once (box then circle, same coordinates); a repeat of the same drag later did create one. I could not reproduce it and did not file it.

## Fix round (2026-12-04, UI Engineer)

Built on `npm run build`, mock adapter, no tokens. Behaviour is described in `outputs-viewer.md` "Implementation notes", "Fix round". "Check" names are the `e2e/outputs-pane.mjs` check labels (flow `X` = layout, drag and tooltip, `X2` = arrivals and Close, `X3` = Ask with a draft; `D` and `G` are the older flows extended). Every check runs at 1024x640 and 1600x1000 in dark and light unless a line says otherwise.

| Finding | State | What changed | Check that proves it |
| --- | --- | --- | --- |
| H1 | Fixed | The pane stays in the visible stage (it never extended under the tray: the stage box is 334 or 520 px, the tray 186; the content did). The detail is now the one scroller, the marks bar is its sticky last child (opaque, at most 60% of the pane, scrolls inside itself on a stage squeezed to its floor), the Marks toggle, request field and Ask the team are one row, and nothing is allowed to shrink to 0. | `X: card open, a draft: keep / discard / toggle / askText / ask is fully inside the pane, visible and clickable` (rect inside the pane and `elementFromPoint` returns the control), `the pane ends above the tray`, `the mark card and the request row do not overlap` (and card/list, row/list), also with the Marks list expanded and with a draft open; `X: squeezed to N px ...` (tray forced to 380 px, 1024x640 only: stage 140 px) keeps Keep mark, the toggle and Ask clickable; `D: ... Ask the team button is inside the stage and clickable (regression: clipped under the tray)` still passes. |
| H2 | Fixed | Compact mark card (62 to 66 px, was about 152): description line, then the comment field (one line, three when focused or filled) with Discard and Keep mark on the same row. Preview floor 120 px, 160 px while a card is open. The Marks list is the part that gives way, measured in `PaneMarksBar`, never under one row (56 px); in a pane too short for a row it says so (`marks-tray-no-room`). | `X: H2 the mark card is compact (at most 84 px)`, `the comment field and the actions share one row`, `the expanded Marks list is never squeezed to nothing (at least one row high)`, `the preview keeps its floor (160 px while a mark is being confirmed)`, `with no card open the marks bar does not cover the preview`. Unit: `listRoom` (`lib/outputMarks.test.ts`). |
| M1 | Open, not mine | Main-process behaviour (the composed revise request is posted as the user's message). Not worked around. | none |
| M2 | Fixed | A mouse drag from one cell to another selects the range (sheet and CSV), native text selection off while the button is down; Highlight opens the draft on release. | `X: M2 a mouse drag over Budget opens a draft`, `the draft is a cell range`, `no native text selection is left over the cells` (and the same for the CSV `Report`). Real mouse (`page.mouse`), not dispatched events. |
| M3 | Fixed (rule), one gap open | A burst after the first automatic open only raises the strip. A later burst switches the pane only if the person has not touched it since it opened (pointer press or movement, wheel, key, focus). Gap: a person who only looks, with the pointer still and no key, still gets the next burst's file (nothing is observable to say otherwise). | `X2: M3 after a pointer over the pane the next file only raises the strip`, `the pane stays on the file the person is reading`, `a third file still only raises the strip`; `A: ... after 5 s of quiet and no engagement a fourth arrival switches the pane` (untouched pane still follows). |
| M4 | Fixed | The stepper and Alt+arrows count in arrival order, oldest first: "1 of 5" is the file made first, Previous is older, Next is newer, and the strip counts files after the shown one. | `X2: M4 the first file made is "1 of 2"`, `Previous (older) is off at 1 of 2 and Next (newer) is on`, `Next shows the newer file ("2 of 2")`, `Previous shows the older file`, `with a third file the label counts it ("1 of 3")`. Unit: `inArrivalOrder`. |
| M5 | Fixed | The refusal is one block above the request row (sentence with "Your marks are kept." and "Go to the question" as a secondary button beside it); the row does not move. | `D: M5 the refusal is a compact block (at most about three lines)`, `the refusal does not move the request row`, `"Go to the question" is a proper (secondary) button`, `the preview keeps its floor (120 px) beside the refusal`. |
| M6 | Fixed | Ask the team keeps an unkept draft as a note first and sends it with the rest; the count, the button name and the status sentence say so; a failed keep sends nothing. | `X3: M6 the button counts the unkept draft`, `the status sentence says the draft went too`, `the draft became a note and both notes were sent`, `the request carries both note ids`, `the draft is gone from the drawing`. |
| M7 | Fixed | Cause found: the opener was recorded on every `openOutputPane` call, so a step inside the open pane (Next, strip Show; the detail remounts, focus is on the body) recorded the page body, and Close focused the body. Now recorded only on closed to open, body excluded; Close picks the first on-screen, non-inert target (opener, toggle, Files tab), focuses it before the pane unmounts and re-checks. | `X2: M7 after Close by mouse focus is on the Files toggle, not the top of the page` (auto-opened pane, Next and Previous, a draft discarded, a real click on Close), `focus returns to the control that opened it (the Files row's Show) or the toggle`. |
| M8 | Fixed | The reason of a dimmed tool is drawn under the strip on hover and focus (`mark-tool-tip`), inside the pane; Escape hides it first. | `X: M8 hovering a dimmed tool shows its reason`, `the tooltip is the data-disabled-reason sentence`, `stays inside the pane`, `goes when the pointer leaves`, `focusing a dimmed tool (keyboard) shows its reason`, `Escape hides the reason and keeps the pane`. |
| L1 | Open | | |
| L2 | Open | | |
| L3 | Open | The pane does say "Select on." through the live region; not re-checked. | |
| L4 | Open | | |
| L5 | Open | | |
| L6 | Fixed | A pdf or other file in the pane says "This file cannot be marked here." | `G: L6 a pdf in the pane says "This file cannot be marked here." and shows no tools` |
| L7 | Open | The empty line under an open list still repeats the summary. | |
| L8 to L12 | Open | L12 may be explained by the new arrival order (it counted newest first); not reproduced. | |

Also changed in `e2e/outputs-pane.mjs` (script fixes from the orchestrator's list): the stale-banner check reads the sentence element only and no longer carries the "[needs holdOnUpdate]" tag (the follow-up checks, the draft kept as a note on version 1 and Show version 2, now run); the "33rd stroke is refused" check waits for the live-region sentence instead of sampling it once (it is set a frame after it is cleared); the background flow finds the first run's tab by `data-run` and, when earlier flows pushed it into "+N more runs", through that menu. Still skipped, with reasons printed: the dock rail geometry (the dock never reports rail at 860 px), the usage-limit refusal (the mock run accepts the request), hidden characters in a note or title (main refuses them), the squeezed stage at 1600x1000 (the tray is docked below at that size).

Measured at 1024x640, dark, a decision card open, a mark card and the Marks list showing (a scratch walk on `e2e/lib.mjs`, not committed; rects are left, top, width, height in window px; light measured the same within 4 px):

| Part | Rect |
| --- | --- |
| stage (`.frame-stage`) | 56, 120, 688 x 334 |
| tray (`.frame-tray`) | 56, 454, 688 x 186 |
| pane | 364, 120, 380 x 334 (bottom 454 = stage bottom, above the tray top) |
| preview region (`.output-detail-body`) | 377, 161, 345 x 160 |
| marks bar | 377, 273, 345 x 173 (bottom 446 inside the pane's padding) |
| mark card | 379, 280, 331 x 66; Keep mark 617, 307, 84 x 26 |
| request row | Marks toggle 379, 358, 98 x 26; Ask the team 612, 358, 98 x 26 |
| Marks list | 379, 388, 331 x 56 (one and a half rows, scrolls) |

With no card open (stage 520 px) and a draft with the list open: preview region 160 px, card 66 px, list 56 px, nothing overlapping.
