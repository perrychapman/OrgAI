# Output pane: see a new file beside the chat, mark it up, ask the team

> Screen note (app redesign, built 2026-12): the project's Files page was rebuilt (a list beside the viewer, a toolbar per file type, Present for slides); the run's output pane keeps its layout. Where this document names controls, panes or layout of that screen, `docs/agent-notes/renderer.md` "App redesign (built 2026-12)" and `docs/design/app-design-system/impl/P8.md` say what is built; the behaviour rules here still hold.

Status: built in the renderer (2026-12-04); see "Implementation notes" at the end for what differs from this text.
Owner request: "The current implementation of the outputs is not very user friendly. When an output is produced, maybe open a window with smooth animation and transition to the side of the chat window so we can immediately see the output. In that window we should be able to highlight or draw on it for follow-ups with the agent."

Read first, not respecified here: `docs/design/outputs.md`, `outputs-2.md` (notes 11.2, revise 11.4, "Usability pass"), `ux-review-outputs-usability.md`, `ui-overhaul/impl-run.md`, `docs/agent-notes/project-features.md` "Run outputs (renderer ...)", `docs/agent-notes/renderer.md`. Existing pieces reused by name: `RunOutputs`, `OutputDetail`, `OutputViewer`, `OutputPreview`, `SlideViewer`, `PanZoomSurface`, `RegionLayer` + `useRegionKeys`, `NoteTools`, `NoteComposer`, `NoteMarks`, `NotesPanel`, `ReviseDialog`, `OutputStepper`, `OutputActions`, `useOutputAnnouncements`, `confirmLeaveOutput`, `outputDetailContext`.

## 0. Summary of decisions

1. One new surface, the **output pane**, is a slide-in panel that sits over the right part of the run's **stage** (the canvas frame's `.frame-stage`), directly beside the dock (transcript and composer). It never covers the decision tray, the composer, the dock or the toolbar.
2. The **Files side tab stays** as the list of every output. Its inline detail (list / detail / split modes) is **replaced** by the pane: Show on a row opens the pane. Reason: two places showing the same output with the same notes state fight each other; the tab is a good index and a poor reader at 280-400 px.
3. Layout never animates. The pane is an overlay animated with `transform` and `opacity` only, so the composer cannot move or reflow.
4. Auto-open on `output.created` / `output.versioned` for the run in view, once per burst, never moving focus, never after the user closed it (until they open it themselves), never from history, never from another run. A setting turns it off (default on).
5. Mark-up is notes with better tools. Text, docx and sheet kinds highlight through the existing `text` / `block` / `cells` anchors. Slides, images, SVG and diagrams add pen and highlighter **ink** (new anchor `ink`) beside Box and Circle. "Ask the team" sends the kept marks through the existing `outputs:revise` (scope `notes`) to this run.
6. Every pointer tool has a keyboard path and every mark appears in a text list.

## 1. Where the pane sits

### 1.1 Position

```
run-body (grid, unchanged)
 canvas-frame (col 1)                                         dock (col 2)
 +-- FrameToolbar --------------------------------------+    +----------------+
 | ... [Files] (output-pane-toggle)                      |    | transcript     |
 +-- FrameStage -----------------------+----------------+    |                |
 |  canvas / conversation / agent view | OUTPUT PANE    |    +----------------+
 |  (stays mounted, not resized)       | (overlay, right|    | composer       |
 +-- FrameFooter / FrameTray ----------+-aligned)-------+    +----------------+
```

- The pane renders in a new optional `overlay` slot of `FrameStage` (`FrameStage({ children, overlay })` -> `<div className="frame-stage"><...children/><div className="frame-stage-overlay">{overlay}</div></div>`). `.frame-stage-overlay` is `position: absolute; inset: 0; pointer-events: none`; the pane itself has `pointer-events: auto`. z-index `var(--z-canvas-overlay)` (5), below `--z-tray` (6), so a decision card is never covered. No new z token.
- The canvas, conversation stage, Pocket Office, Factory Floor and agent view stay mounted and are **not resized** (no ReactFlow resize, no fit change, no Factory canvas context churn). The part under the pane is simply covered. While the pane is open the covered stage content is `inert` only in takeover mode (1.3), so Tab does not enter hidden controls; in beside mode the visible part stays interactive.
- It is DOM-after the stage content and before `FrameFooter` / `FrameTray`, so Tab order is stage content, pane, plan strip, decisions, composer, dock (this follows the existing DOM order of the run view).
- Mounted by `LiveRunView` as `<OutputPane runId projectId />` passed to `FrameStage overlay`. It renders nothing (not even the toggle) for runs that cannot make outputs: Chat (quick), setup-like and trust-restricted runs, and runs of projects with no store entry. The existing rule applies: outputs exist only for work runs of stored projects.

### 1.2 Reuse versus replace the Outputs side tab

- `side-tab-outputs` (label "Files", count) **stays**; `RunOutputs` keeps the list, notice line, empty state and `OutputRow`/`OutputActions`. The `run-output-detail`, `run-output-backbar`, `run-output-stepbar` and the `data-mode=detail|split` branches are removed; `data-mode` is always `list`. `OutputRow` Show calls `openOutputPane(runId, id, { by: 'user' })`. The row for the shown output keeps `aria-current` and `data-current`.
- Transcript `output-write-show`, the RunMeta `run-meta-outputs` chip and History's "N outputs" open the pane the same way (explicit open, 3.4).
- Fallback: when the run has no stage (it cannot happen in `LiveRunView` today) the old inline detail stays; not specified further.
- The project tab `OutputsView` and the Larger view dialog are unchanged. The pane has a "Larger view" button (`output-pane-expand`) that opens `OutputViewer` for the same output with the same `OutputDetailValue`; closing the dialog returns focus to that button.

### 1.3 Width rules

Let `S` = the stage width in px (`.frame-stage` clientWidth), measured with a `ResizeObserver` (as `OutputViewer` does).

| Case | Rule |
| --- | --- |
| `S < 560` | **Takeover**: pane width = `S`. The covered stage content is `inert` and `aria-hidden`; the toolbar, tray and composer stay usable. `data-mode="takeover"`. |
| `S >= 560` | **Beside**: width = `clamp(380px, 45% of S, 680px)`, and never more than `S - 200px` (a 200 px strip of the stage stays visible). `data-mode="beside"`. |
| User dragged the edge | Width = saved value (`localStorage['orgai.outputPane.width']`, px) clamped to `[320, S - 200]`; takeover still applies under 560. Reset by double-click on the handle. |

Expected values (estimates from the current shell: sidebar about 240 px, dock `clamp(280px, 28cqi, 400px)`; **measure in the e2e**, do not trust these):

- 1024x640, dock open: main about 780, dock 280, `S` about 500 -> takeover (pane about 500 wide, canvas hidden under it, dock fully visible beside it).
- 1024x640, dock hidden: `S` about 780 -> beside, about 380.
- 1024x640, dock rail (composer under the canvas): `S` about 740 -> beside, about 380; composer region is below the stage and untouched.
- 1600x1000, dock open: `S` about 960 -> beside, about 430.
- 1600x1000, dock hidden: `S` about 1340 -> beside, about 600.

The resize handle (`output-pane-resize`, the shared `ResizeHandle`, a separator with arrow-key resize, 16 px steps) sits on the pane's left edge in beside mode only.

Height: the pane fills the stage height (stage height at 1024x640 is about 330-400 px after toolbar, tray and footer). Inside, the header (40 px) and the marks bar (one line, 36 px) are fixed; the preview is the only scroller. The tool strip is part of the header row (6.1) so the preview keeps at least 200 px at 640 px of window height. A decision card growing the tray shrinks the stage and the pane with it; below 160 px of preview height the marks tray collapses to its summary line.

### 1.4 Coexistence with the dock states

`.run-body[data-dock]` is `open`, `hidden` or `rail` (`LiveRunView`). The pane is inside the canvas frame, so it does not depend on the dock for layout and never changes `data-dock`.

- `open`: pane beside the dock (as drawn). Composer is in column 2; its width does not change.
- `hidden` (user pressed Hide): stage has the whole width; pane opens as usual. The composer is hidden; the pane never un-hides the dock, never asks to. "Ask the team" does not need the composer. Say so in the status line if a send is refused because the run is held (see 5).
- `rail` (under 900 px of run-body width with no saved choice, or no room): composer is under the canvas (col 1, row 2). The pane covers the stage only, so the composer stays visible and typeable under it. The resize handle is hidden under 900 px.
- Under 900 px of run-body width: takeover applies whenever `S < 560`, which is the normal case; the Files tab is the rail's tab (it opens with `dock-show` as today). Opening a file from Files while the dock is a rail shows the pane and does not need the dock. Esc or the Close button returns to the canvas.

## 2. Auto-open

### 2.1 What opens it

The pane opens on a **live** `output.created` or `output.versioned` event (store `handleEvent`, `useAppStore.ts` ~2217) when **all** hold:

1. The event's run is in the chain of the run the user is looking at (`chainOf(summaries, runId)`; a continuation or any report counts, as in `outputsOfRuns`).
2. The setting "Open new files beside the chat" is on (2.6).
3. The chain's pane is not suppressed by the user (2.3).
4. The output's kind is previewable (`OUTPUT_PREVIEW_KINDS`). A `pdf` or `other` arrival does **not** open the pane (it would show an empty "Open" state); it still raises the toggle count (2.2) and the existing announcement.
5. The event is not history: `useOutputPaneAutoOpen` initialises from the first loaded list of the chain exactly as `useOutputAnnouncements` does (snapshot of ids and versions; nothing in it can open the pane) **and** the event's `output.updatedAt` is within the last 60 s of the renderer's clock at arrival. Both are required; either failing means "not live".
6. The run view is mounted (not the Dashboard or another run). A run in the background never opens a pane: store state for that chain is only updated (count and "New" badge), and when the user later opens that run nothing auto-opens for events that already happened.

Chat runs: no pane (1.1). Replay (opening an old or ended run, loading earlier sessions, reconnecting): never opens.

### 2.2 Several outputs close together (a burst)

- A **burst** starts at the first eligible arrival and ends when 4 s pass with no further arrival (sliding window, hard cap 20 s, then a new burst).
- The pane opens at once on the **first** output of the burst (no delay; the owner wants to see it immediately) and **stays on it** while the burst lasts. Later arrivals in the burst do not switch the pane. They add to a status strip (`output-pane-new`): "2 more files arrived" with a Show button (`output-pane-new-show`) that opens the newest of them. The count is read from the list when spoken, as `useOutputAnnouncements` does.
- After the burst, a new eligible arrival switches the pane only if the user has not **engaged** with the pane since the last auto-switch. Engaged = focus inside the pane in the last 20 s, a pointer tool other than Select chosen, a mark draft or unsent kept mark on the shown output, an older version being viewed, or the editor open. If engaged, the arrival goes to the status strip instead (never replaces what they are working on).
- A new version of the **shown** output: if not engaged, the pane follows the new version (status "Updated to version 3."); if engaged with marks, see 5.4.
- The toolbar toggle (`output-pane-toggle`, label "Files", icon `PanelRight`) shows a count "N new" (`output-pane-toggle-count`) for arrivals not yet shown while the pane is closed; it clears when the user opens the pane. No animation on it.

### 2.3 After the user closes the pane

- `closedByUser` is set on the chain when the user closes the pane with the Close button, Esc in the pane, or the toolbar toggle. It is stored in the Zustand slice `outputPaneByChain[chainKey]` (memory only; an app restart or a new chain resets it).
- While `closedByUser` is true nothing auto-opens or auto-switches for the chain (rest of the conversation, including its continuation runs: the key is `chainKeyOf`, not the run id).
- It is cleared only by an **explicit open**: Show on a Files row, `output-write-show`, the toggle, `run-meta-outputs`, or "Show" in the new-files strip. After an explicit open, auto-open works again from the next burst.
- Closing the pane because the run was left, the view changed, or a takeover ended is **not** a user close.
- Suppressed arrivals only raise the toggle count and the existing polite announcement. No other cue.

### 2.4 Focus and typing

- Opening never moves focus. The pane is not focused, does not call `focus()`, does not scroll the dock or the document (`lib/scrollWithin.ts` rules apply; no `scrollIntoView`). If focus is in the composer or any text field, `document.activeElement` is identical before and after, and the draft, selection and caret are untouched. A decision card does not take focus from a text field (existing rule); the pane follows the same rule.
- The pane is reachable by Tab after the stage content, and by the toggle button. After an auto-open, the status line (`output-pane-status`) says how to get there: "Opened beside the conversation. Press Tab from the canvas to reach it, or choose Files." Spoken once, through the pane's own live region (2.5).
- An explicit user open (Show, toggle) with the keyboard moves focus to the pane heading (`output-pane-title`, `tabIndex=-1`), as the detail heading does today. With a pointer it does not move focus off the button the user used.
- The pane never opens over an open decision: the tray is outside its box. A decision card needing attention is therefore never hidden by an arrival.

### 2.5 Announcements

One merged sentence through the existing polite frame announcer (`useFrameAnnounce`), still throttled to one per 5 s: `useOutputAnnouncements` gets an `opened` flag and appends "Opened beside the conversation." So "Produced Project plan. Opened beside the conversation." The pane has **one** other live region (`output-pane-live`, `role="status"`, sr-only) for mark and send results (section 7). The pane's own motion never speaks.

### 2.6 Setting

- Label: **Open new files beside the chat**. Helper line: "When a team makes a file, show it next to the conversation. You can always open files from the Files tab." Default **on**.
- Lives in **Settings > Appearance**, a new row `setting-open-outputs-beside-chat` (`Switch` through `SettingRow`) under the "Run view" group, next to the activity dots switch (same precedent: a renderer-applied switch on `AppearanceSettings`).
- Contract: `AppearanceSettings.openOutputsBesideChat?: boolean`, missing = true, normalised in `normalizeAppearance`. The renderer reads it through `currentAppearance()` / `subscribeAppearance` as `Sidebar` does for `sidebarActivityDots` (views never read settings directly otherwise).
- Off means: auto-open and auto-switch never happen; arrivals raise the toggle count and the announcement ("Produced Project plan."), and everything manual still works.

## 3. Motion

Motion tokens only (`tokens.css`): `--dur-fade` 80 ms, `--dur-fast` 100 ms, `--dur-base` 160 ms, `--dur-slow` 260 ms, `--ease-out`, `--ease-in`. No new duration. The pane adds one loop: none.

| Moment | What moves | Duration and easing | Notes |
| --- | --- | --- | --- |
| Open (auto or explicit, pointer) | Pane `transform: translateX(24px) -> 0` and `opacity 0 -> 1` | `--dur-slow`, `--ease-out` | Overlay only. The stage content, the composer, the dock and the tray do not move or resize. `will-change: transform, opacity` only while `data-state=opening`. |
| Close | Pane `translateX(0 -> 16px)` and `opacity 1 -> 0` | `--dur-fast`, `--ease-in` | Unmounted on `transitionend` (timeout fallback 160 ms). Focus: 3.2. |
| Output to output (auto switch, new-files Show, stepper click) | Body only: outgoing `opacity 1 -> 0` in `--dur-fade`; incoming `opacity 0 -> 1` and `translateY(4px) -> 0` in `--dur-base`, `--ease-out`. The header text swaps instantly. | as listed | One in flight; a new switch retargets from the current opacity (CSS transition, never queued). |
| Keyboard step (Alt+Left / Alt+Right, existing `stepKeyHandler`), Esc, tool change, tool strip arrows | **Nothing**: instant | none | Frequent keyboard actions stay immediate. |
| New version of the shown output | Nothing (status text and a version change) | none | No flash, no pulse. |
| Ink drawing, erasing, marks appearing | Nothing | none | Strokes render directly under the pointer. No draw-in animation. |
| Takeover versus beside change on window resize | Nothing | none | Width snaps; the resize is a user action. |

Reasons: the open slide shows where the pane came from (the right, where the chat is) and that it is a layer over the stage; the 24 px travel is small enough that it is a change cue, not a stage effect. The close is shorter and eased in so dismissal feels immediate.

Rules:

- **No layout shift.** The pane is `position: absolute` inside `.frame-stage-overlay`. It animates `transform`/`opacity` only; `contain: layout paint` on the pane. The composer region, the dock, the tray and the toolbar are siblings or ancestors that receive no style change when the pane opens, so the composer text cannot reflow. Only takeover mode toggles `inert` on the stage content (no geometry change).
- **Reduced motion and Pause motion.** Under `@media (prefers-reduced-motion: reduce)` and `:root[data-reduce-motion='on']` (which also covers `noMotion`, the app's "no motion at all") the pane appears and disappears instantly: `transition: none; animation: none; transform: none; opacity: 1` at the end state; the body switch is an instant swap. One rule in `styles/output-pane.css` with both selectors, as `motion-design` requires. `useReducedMotion()` is used only to skip the `transitionend` wait and unmount at once. "Pause motion" of the Factory Floor is a scene control and does not apply to the pane; the global no-motion switch does.
- State is never only motion: the pane being open is carried by its heading, `data-state="open"` and the toggle's `aria-expanded`.
- Interruption: closing during opening reverses from the current transform and opacity; opening during closing the same. Rapid auto-open then user Close within 260 ms ends closed and sets `closedByUser`.
- Performance: nothing animates a gradient, shadow or filter; the glass `backdrop-filter` of the pane is static (it is allowed to be present; if it costs frames at 1600x1000 the pane drops to `--glass-strong` without blur, see open question 6).

## 4. Mark-up

### 4.1 Tool strip

A small toolbar in the pane header row (`mark-tools`, `role="toolbar"`, `aria-label="Mark-up tools"`, `useRovingFocus`: one Tab stop, arrows move, Home/End). Six `IconButton`s with `aria-pressed`; exactly one is pressed.

| Tool | Icon (lucide) | Label | `testId` |
| --- | --- | --- | --- |
| Select | `MousePointer2` | Select | `mark-tool-select` |
| Highlight | `Highlighter` | Highlight | `mark-tool-highlight` |
| Draw | `Pen` | Draw | `mark-tool-draw` |
| Erase | `Eraser` | Erase | `mark-tool-erase` |
| Box | `Square` | Box | `mark-tool-box` |
| Circle | `Circle` | Circle | `mark-tool-circle` |

Select is the default and the state after Esc. The existing Add note menu (`output-note-add`) stays for the Larger view and for the Notes workflow; in the pane the strip replaces its "Mark an area" group (the pane passes `regionTool` through the same `OutputDetailValue.regionTool`, widened: `RegionTool = 'off' | 'box' | 'ellipse' | 'pen' | 'highlighter' | 'erase'`; `off` is Select; text Highlight is a separate `markMode: 'select' | 'highlight'` so text kinds do not use region state).

### 4.2 Which tool works on which kind

| Kind | Select | Highlight | Draw | Erase | Box / Circle | Anchor created |
| --- | --- | --- | --- | --- | --- | --- |
| markdown, text, json | yes (text selection) | **text highlight** | disabled | disabled | disabled | `text` |
| docx | yes | **block highlight** | disabled | disabled | disabled | `block` |
| csv, xlsx | yes (cell range) | **cell highlight** | disabled | disabled | disabled | `cells` |
| pptx (slides) | yes | **ink, highlighter** | **ink, pen** | erase draft strokes | yes | `ink` / `region` |
| image, svg, mermaid (diagram) | yes | **ink, highlighter** | **ink, pen** | erase draft strokes | yes | `ink` / `region` |
| pdf, other | strip hidden | | | | | none (open-only state) |
| Compare, Edit, Versions modes | strip hidden (as `NoteTools` returns null outside preview) | | | | | |

A disabled tool is `aria-disabled="true"` (stays focusable), `data-disabled-reason`, and described by `mark-tool-reason` (sr-only, id on the strip): "Drawing works on slides, images, diagrams and SVG. Select text to highlight it." (text kinds) or "Select cells to highlight them." (sheets). Its tooltip is the same sentence. Clicking a disabled tool announces the reason through `output-pane-live`.

Out of scope, stated: **freehand ink over scrolling document or sheet content** (docx pages, sheet grids, text, markdown, csv). Those scroll and reflow, so a drawing has no stable fraction of the content. Highlight on them uses the existing anchors only.

### 4.3 Highlight on text kinds, docx blocks and sheet cells

- Behaviour with Highlight on: when a text selection (or a cell range, or a docx block range) settles (`mouseup` / `keyup` with Shift, existing selection plumbing writing `ctx.selection`), a **mark draft** is created from it using the same anchor builders as today. With Select on, nothing is created until the user chooses Add note, as now.
- Keyboard path: Shift+Arrow selection in the preview (existing) then Enter while Highlight is on creates the draft; Esc cancels and returns to Select. Cells: arrow keys with Shift select a range (existing grid keys), Enter creates the draft.
- Kept marks render with the existing `NoteMarks` highlight styling. Text content stays plain text: `quote`, `labels` and cell values are untrusted document text, shown only as text nodes after `showHidden`, clipped to `OUTPUT_NOTE_QUOTE_MAX_CHARS` / label caps, never as HTML or markdown.

### 4.4 Ink on drawing kinds

New anchor (contract change, section 9):

```ts
| { type: 'ink'; slide?: number; tool: 'pen' | 'highlighter'; strokes: [number, number][][] }
```

`x`, `y` are fractions 0..1 of the drawing (the same natural-size box `RegionLayer` uses), at most `OUTPUT_INK_MAX_STROKES = 32` strokes and `OUTPUT_INK_MAX_POINTS = 4096` points in total per note, each stroke at least 2 points. `slide` is 1-based for decks.

- `InkLayer` (new) mounts in the same host as `RegionLayer` (PanZoomSurface content box, slide stage), same pointer-capture and `point()` mapping, so ink follows pan and zoom. It is a sibling above the regions: an `<svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">` with `<path>`s, `vector-effect="non-scaling-stroke"`.
- Pen: stroke width 2.5 px on screen at any zoom, `stroke: var(--accent)`, round caps and joins. Highlighter: 14 px, `stroke: var(--mark-highlight)` (a new token, translucent, defined in the dark, light and system blocks of `tokens.css`; `tokens.test.ts` covers it), `stroke-linecap: butt`, drawn under pen strokes. Both draw a 1 px under-halo in `var(--bg-elev)` (pen) so they keep 3:1 against both white slides and dark images; verify by eye (open question 6).
- Capture: pointer down starts a stroke, move adds points at least 0.002 apart (use `getCoalescedEvents()` when present), up ends it. Points are rounded to 3 decimals, clamped to 0..1. On up, the stroke is simplified (Ramer-Douglas-Peucker, tolerance 0.0015) so a typical stroke is far under the cap. A stroke of fewer than 2 points, or a tap, is dropped. Strokes drawn outside the drawing are clamped to its edge.
- Caps: a stroke that would exceed 32 strokes or 4,096 points is refused with the announcement "This mark is full. Keep it or discard it, then start a new one." The draft card shows "12 of 32 strokes" only after 24 strokes (`mark-draft-count`, quiet text), never a bar.
- Pan and zoom while a pointer tool is on: drag draws; to pan hold Space and drag (the existing viewport pan with a tool on stays as built), wheel and `+ - 0` zoom keys still work. The slide stage does not pan.
- Highlight and Draw on a slide mark the **current** slide only (`slide: n`); moving to another slide with a draft asks through the draft card (4.6).
- Erase: with the Erase tool, dragging across a **draft** stroke removes that whole stroke (hit test within 8 px). It never touches kept marks (they are removed from the Marks list, 4.6). Erase on an empty draft does nothing and says nothing. Pointer-only; the keyboard route to remove a mark is the Marks list (4.5).
- Box and Circle: unchanged `region` anchors from `RegionLayer`.

### 4.5 Keyboard path for every pointer tool

The model is `useRegionKeys`: the drawing viewport (`tabIndex=0`, role `application`? no: keep the existing role and name, "Slide 3" / "Image" / "Diagram") handles keys when `e.target === e.currentTarget`.

- Box, Circle: unchanged (Enter places a default box, arrows move, Shift+arrows resize, Enter confirms into a draft, Esc cancels / turns the tool off).
- Draw (pen): same placement keys; confirming creates an `ink` pen anchor whose stroke is the rectangle outline of the box (5 points, closed) via `lib/outputInk.ts` `inkFromBox(box, 'pen')`.
- Highlight (highlighter) on drawings: same placement keys; confirming creates a highlighter anchor of horizontal strokes across the box, spaced by the highlighter width as a fraction of the box height, at most 8 strokes (`inkFromBox(box, 'highlighter')`).
- Erase: no placement; the keyboard route is "Remove" on a row of the Marks list and Delete on a focused row. The tool's description says so (`aria-describedby`).
- `useRegionKeys` gains `shape: 'box' | 'ellipse' | 'pen' | 'highlighter'` (read from `regionTool`); the draft in `RegionLayer` renders a dashed rectangle for the ink shapes (same `draft` class); announcements as today: "Area placed. Arrow keys move it, Shift with arrows resizes it, Enter confirms, Escape cancels."
- Tool strip keys: arrows move among the six tools, Space or Enter presses. While the viewport has focus and a tool other than Select is on, Esc first cancels a placed area, then returns to Select (announce "Select tool on."), and only then (second Esc, focus still in the pane) closes the pane.

### 4.6 From a mark to a follow-up

1. **Mark.** A pointer or keyboard action makes a **draft** (strokes, a region, a selection). The draft is drawn dashed or translucent (`data-draft="true"`).
2. **Mark card** (`mark-draft`) appears in the pane's marks bar, not over the drawing: a one-line description from `anchorDescription` (extended for ink, 4.8), an optional comment textarea (`mark-draft-text`, label "Comment (optional)", up to `OUTPUT_NOTE_TEXT_MAX`), and two buttons: **Keep mark** (`mark-draft-keep`, primary) and **Discard** (`mark-draft-discard`). Focus is **not** moved to the card by a pointer mark; after a keyboard confirm (Enter) focus moves to the comment textarea so the user can type at once (Esc there returns focus to the viewport and keeps the draft).
3. **Keep** calls `outputs:noteAdd` with `{ anchor, text, version }`. The text is the typed comment, or, when empty, the default `MARK_DEFAULT_TEXT = 'Please look at the marked part.'` (a note requires 1..2000 characters; see open question 2). The kept mark is a normal note: it shows in `NotesPanel`, `NoteMarks`, the Files badge `openNoteCount`, and survives closing the pane, switching output, leaving the run and restarting the app. Kept marks are therefore never lost by closing.
4. **Ask the team** (`ask-team`, primary, in the marks bar; label "Ask the team", with the count in its accessible name: "Ask the team about 3 marks") sends **all open notes on the shown version** through `outputs:revise` with `scope: 'notes'`, `noteIds`, `instruction` = the optional request text (`ask-team-text`, label "Add a request (optional)") and `target: { type: 'run', runId }` where `runId` is the run in view when it is in `reviseOptions` for the output (live, held or continuable). If the run in view is not offered, the button opens the existing `ReviseDialog` preloaded with scope Notes and the choices it shows today (target picker). The request text is untrusted-input to the agent only; nothing it contains is rendered as markup.
5. Success: notes become `sent` (main), the marks bar says "Sent to the team. They will answer in this conversation." (live region), `RevisionStatus` (existing) shows "Waiting for the team" until `output.versioned` with `answers`, and the new version arrives per 2.2 and 5.4.
6. The agent does not see the drawing. Main's `revise.ts` turns an ink anchor into words: tool, slide, the bounding box in percent of the drawing, and the comment (open question 3).
7. The Marks list (`marks-tray`, a disclosure `marks-tray-toggle` "Marks (3)", listing `mark-row`s with description, comment, **Show** (`showNote`), **Remove** (`noteRemove`, asks first through `useConfirm` only for a mark that has been sent, otherwise immediate)) is the text alternative and the keyboard route for removing marks.

### 4.7 Text alternatives

- Ink, regions and highlights are `aria-hidden`; their meaning is in the Marks list and the live region.
- Ink description (pure, `lib/outputMarks.ts` `inkDescription(anchor)`): `${slide ? 'Slide n, ' : ''}${tool === 'pen' ? 'pen drawing' : 'highlight'} ${where}`, where `where` is the bounding box centre placed on a 3 by 3 grid: "at top left", "at top", "at top right", "at left", "in the middle", "at right", "at bottom left", "at bottom", "at bottom right"; if the box spans more than 60% of the width or height, "across the whole slide" / "across the whole image". Examples: "Slide 2, pen drawing at top right", "Highlight in the middle".
- Pins (`output-ink-pin`, same look as `output-region-pin`, numbered through `pinNumbers`) are `aria-hidden` and not focusable, as today; the Marks list row is the focusable equivalent.
- The viewport's accessible name is unchanged; while a tool is on, an sr-only description names the tool and how to use it with the keyboard.

### 4.8 Pure helpers

`lib/outputInk.ts` (new, unit-tested): `simplifyStroke`, `clampStroke`, `countPoints`, `fitsCaps(strokes)`, `boundsOf(strokes)`, `inkFromBox`, `hitStroke(strokes, point, tolerance)`, `inkPath(stroke)` (SVG path string). `lib/outputMarks.ts` (new): `toolsFor(kind)` (the 4.2 table, with reasons), `inkDescription`, `markDefaultText`, `askPlan(notes, options, runId)` (decides direct send, dialog or refusal), `marksStatusLine`. `lib/outputPane.ts` (new): `paneWidth(S, saved)`, `paneMode(S)`, `decideAutoOpen(state, event, now)` (the 2.1 conditions), `burstStep(burst, event, now)`. `lib/outputNotes.ts` gains the `ink` case in `anchorDescription`, `noteStyleOf` stays, `hasRegionTool` stays.

## 5. States

### 5.1 Loading

`output-preview[data-state=loading]` as today, inside `output-pane-body`. The header shows the title and kind chip at once (from the index entry); the tool strip is shown but all tools are `aria-disabled` with the reason "Loading the file." The loading pulse follows the existing rule (opacity 0.6 to 1 at `--dur-pulse`, off under reduced motion), only on the preview placeholder. Status line: "Loading preview."

### 5.2 Preview refused or unavailable

`output-preview[data-state=refused]` with main's sentence (plain text), plus the kind's existing actions in More (Open, Show in folder). The strip is hidden. Auto-open does not open for a refused preview that is known refused (kinds `pdf`, `other`); for a refused preview discovered after opening, the pane stays open and says the sentence.

### 5.3 File missing

`output-missing` as today: "This file is missing." plus Remove from list in More. Strip hidden. Kept marks remain in the Marks list with the line "The file is missing, so marks cannot be shown on it." Ask the team stays enabled (the team can regenerate).

### 5.4 A new version arrives while marks are unsent

Unsent = a draft, or kept notes with status `open` on the shown version.

- Not engaged and no marks: the pane follows the new version (2.2).
- Engaged or any mark: the pane **stays on the viewed version** and shows a banner (`output-pane-stale`, a `Banner`, polite) : "Version 3 arrived. Your marks are on version 2." with **Show version 3** (`output-pane-stale-show`) and **Stay on version 2** (`output-pane-stale-stay`, dismisses the banner for that version). Marks stay attached to version 2 (anchors are of the version they were made on) and show only while version 2 is shown; the existing old-version banner and Restore apply as today. Show version 3 with a draft asks first (the draft card's confirm, 5.5). Ask the team always sends the viewed version.
- Ink and regions are never carried to a new version.

### 5.5 Unsent marks when the pane closes or the run is left

- **Draft present** (strokes, region, selection or comment text not kept) and the user closes the pane, switches output, steps, or changes tool kind: `useConfirm` dialog "Keep this mark?" (body: the description; buttons **Keep mark**, **Discard**, **Cancel**; Cancel and Esc keep the pane and the draft). This reuses the dirty-guard pattern (`confirmLeaveOutput`): `OutputDetailValue.guard()` also answers for a draft.
- **Kept, unsent marks**: nothing blocks. Closing is silent. The Files row badge `openNoteCount` ("2 notes") and the pane's marks bar when reopened are the cue.
- **Leaving the run or the project** with a draft: the draft is kept automatically as a note with the default text (never lost, no blocking dialog on navigation) and the Files badge shows it. Open question 4.
- A refused or failed `noteAdd` keeps the draft and says "Could not keep this mark. Try again." (`mark-draft-error`, `role="alert"` via `output-pane-live`).

### 5.6 Send refused

`outputs:revise` returns `{ refused }`, or `reviseOptions` lists the run as `held`.

- Held run, open card, usage limit and any other refusal: the marks bar shows (`ask-team-refused`, `role="status"` through `output-pane-live`, plain text) main's sentence verbatim, then "Your marks are kept." For a held run with an open card (reviseOptions state `held`) the sentence is "The team is waiting for your answer to a question first." with **Go to the question** (`ask-team-goto`), which moves focus to the first decision button using the same handler as Ctrl+. (`FrameTray` shortcut). For a usage limit: main's sentence, then "Your marks are kept. You can send them when the limit lifts."
- The button stays enabled until the request starts (accessibility rule), shows loading while pending, and returns to enabled on refusal. Nothing is cleared on refusal: marks, request text and focus stay.
- No target available and `newRunAllowed` false: "No run can take this right now." with a link-style button "Choose where to send it" that opens the `ReviseDialog`.

### 5.7 Other states

- Output removed while shown (forgotten / deleted): the pane closes **without** setting `closedByUser`, focus to the toggle; status "That file was removed."
- Empty (no outputs yet, pane opened from the toggle): "No files yet. When the team makes one, it opens here." with no strip.
- Window resize across 560 px of stage with a draft: the draft persists (same component instance; takeover/beside is a data attribute, not a remount).

## 6. Structure, copy and keyboard

### 6.1 Pane anatomy

```
output-pane [role=region aria-labelledby=output-pane-title]
  header: [OutputKindIcon] output-pane-title (h3, clamp, plain text)  [kind chip] [v2 of 3]
          OutputStepper | mark-tools | Larger view | More (OutputActions) | Close
  output-pane-status   (visible, one line, polite via output-pane-live)
  output-pane-stale / output-pane-new   (banners, when needed)
  output-pane-body     (OutputDetail body: preview or editor, only scroller)
  marks bar: mark-draft | marks-tray-toggle (Marks (n)) | ask-team + ask-team-text
```

At the 1024x640 takeover width (about 500 px) the header wraps to two rows: row 1 icon, title, version, Close; row 2 stepper, tool strip, Larger view, More. Row 2 may scroll no further; the tool strip is six 28 px icon buttons (168 px) and fits.

### 6.2 Copy

Plain words, sentence case.

| Where | Text |
| --- | --- |
| Region label | "Output" (`aria-label` of the pane region: "File: <title>") |
| Toggle | label "Files", tooltip "Show the latest file beside the conversation", pressed state via `aria-expanded`; with count: "Files, 2 new" |
| Close | "Close", tooltip "Close (Esc)" |
| Larger view | "Larger view" |
| Tool strip | names in 4.1; tooltips: Select "Select (default)", Highlight "Highlight text, cells or an area", Draw "Draw with a pen", Erase "Erase a drawn stroke you have not kept", Box "Mark a box", Circle "Mark a circle" |
| Disabled tool reasons | Draw / Erase on text: "Drawing works on slides, images, diagrams and SVG. Select text to highlight it." Draw / Erase on sheets: "Drawing works on slides, images, diagrams and SVG. Select cells to highlight them." Box / Circle on text and sheets: "Boxes and circles work on slides, images, diagrams and SVG." |
| Tool on, announcement | "Highlight on. Select text, then Enter to mark it." / "Draw on. Drag on the drawing, or press Enter to place an area." / "Erase on. Drag across a stroke you have not kept." / "Select on." |
| Mark draft description | from `anchorDescription` / `inkDescription` |
| Mark card | "Comment (optional)", placeholder "What should the team change here?", **Keep mark**, **Discard**, counter "26 of 32 strokes" |
| Marks bar | "Marks (3)", empty "No marks yet." |
| Marks status line | "3 marks ready to send." / "No marks yet. Choose a tool, then mark the file." |
| Ask the team | button **Ask the team**; request label "Add a request (optional)"; placeholder "For example: make this section shorter." |
| Pending | "Sending..." (button loading) |
| Success | "Sent to the team. They will answer in this conversation." |
| Refused (held) | "The team is waiting for your answer to a question first. Your marks are kept." + **Go to the question** |
| Refused (other) | main's sentence + " Your marks are kept." |
| New files strip | "2 more files arrived" + **Show** (singular: "1 more file arrived") |
| Stale banner | "Version 3 arrived. Your marks are on version 2." **Show version 3** / **Stay on version 2** |
| Auto-open status | "Opened beside the conversation. Press Tab from the canvas to reach it, or choose Files." |
| Follow status | "Updated to version 3." |
| Keep confirm | title "Keep this mark?" body "<description>. It has not been kept yet." buttons **Keep mark**, **Discard**, **Cancel** |
| Keep failed | "Could not keep this mark. Try again." |
| Mark full | "This mark is full. Keep it or discard it, then start a new one." |
| Missing | "This file is missing." / marks line "The file is missing, so marks cannot be shown on it." |
| Open-only | "This kind of file opens in another app." with Open in More (existing `canOpenOutput`) |
| Removed | "That file was removed." |
| Setting | "Open new files beside the chat" and its helper (2.6) |
| Announcements | "Produced Project plan. Opened beside the conversation." / "Produced 3 outputs. Opened beside the conversation." / "Area marked. Choose Keep mark, or add a comment first." / "Mark kept." / "Mark discarded." / "Mark removed." / "Select on." / "Output pane closed." (only on Esc or the Close button, so a screen-reader user hears where focus went) |

Titles, quotes, labels, cell text and file names are untrusted: plain text nodes, hidden characters written out by `showHidden`, clipped with `ClampText` where long, never HTML, markdown or links.

### 6.3 Test ids (all new unless noted)

`output-pane` (`data-state`: opening | open | closing; `data-mode`: beside | takeover; `data-auto`: true when opened by the setting; `data-kind`; `data-output-id`), `output-pane-title`, `output-pane-close`, `output-pane-expand`, `output-pane-resize`, `output-pane-toggle`, `output-pane-toggle-count`, `output-pane-live`, `output-pane-status`, `output-pane-body`, `output-pane-empty`, `output-pane-new`, `output-pane-new-show`, `output-pane-stale`, `output-pane-stale-show`, `output-pane-stale-stay`, `mark-tools`, `mark-tool-select`, `mark-tool-highlight`, `mark-tool-draw`, `mark-tool-erase`, `mark-tool-box`, `mark-tool-circle` (each `aria-pressed`, `data-disabled-reason`), `mark-tool-reason`, `ink-layer` (`data-tool`, `data-strokes`, `data-points`), `ink-stroke` (`data-tool`, `data-draft`), `output-ink-pin`, `mark-draft`, `mark-draft-description`, `mark-draft-text`, `mark-draft-count`, `mark-draft-keep`, `mark-draft-discard`, `mark-draft-error`, `marks-tray`, `marks-tray-toggle`, `mark-row` (`data-anchor`, `data-status`), `mark-row-show`, `mark-row-remove`, `ask-team`, `ask-team-text`, `ask-team-status`, `ask-team-refused`, `ask-team-goto`, `setting-open-outputs-beside-chat`. Reused unchanged: `side-tab-outputs`, `side-tab-outputs-count`, `run-outputs`, `run-output-row`, `run-output-show`, `output-write-show`, `output-write-row`, `output-detail`'s inner ids (`output-preview`, `output-missing`, `output-more`, `output-actions`, `output-note-*`, `output-region-layer`, `output-region-pin`, `output-live` is **not** mounted in the pane: `output-pane-live` replaces it, one region per surface), `output-dialog`, `output-notice`. Removed from `RunOutputs`: `run-output-back`, `output-detail` inline mode (the testid `output-detail` remains inside the pane body so existing selectors keep working; `OutputDetailValue.surface` gains `'pane'`).

### 6.4 Keyboard order (Tab)

Stage content (canvas / conversation) -> **pane**: heading (only focus target via programmatic focus, not a Tab stop) -> Stepper prev, next -> tool strip (one stop, arrows inside) -> Larger view -> More -> Close -> preview viewport (`tabIndex=0`) -> (draft card: comment, Keep mark, Discard, only when a draft exists) -> Marks toggle -> (Marks rows, when open: Show, Remove) -> request field -> Ask the team -> plan strip -> decision tray -> composer -> dock.

Keys: Esc in the pane (not in the composer): a menu or dialog first (`overlayOwnsEscape`), then a placed area, then a non-Select tool, then close. Alt+Left / Alt+Right step outputs (existing). Ctrl/Cmd+Shift+M still adds a note on the selection (host check includes `[data-testid=output-pane]`; `NoteTools` currently matches only `output-detail` and `output-dialog`, change to include the pane). Delete on a focused `mark-row` removes it. No new global shortcut (open question 5).

Close focus rule: when focus is inside the pane at close it returns to the element that opened it if still in the document, else `output-pane-toggle`, else the Files tab. It never goes to the composer unless the composer already had focus (then it simply keeps it).

## 7. Live regions

One polite region in the pane (`output-pane-live`, sr-only `role="status"`); the visible `output-pane-status` mirrors the latest line but is not itself a live region. A mark, a kept note or a send result are spoken once each. A tool change speaks its one-line description. Motion never speaks. The frame's one `tray-announce` carries the merged "Produced ... Opened beside the conversation." line (2.5); no third region. Repeated identical sentences are cleared first (the `say()` pattern in `RunOutputs`).

## 8. Themes and sizes

- Both themes: all colours are tokens. New: `--mark-highlight` (translucent fill for the highlighter) in the dark, light and system blocks. Pen and region use `--accent` / `--accent-soft`; the pane uses the glass surface tokens of the dock (`--glass-strong`, `--glass-line`, `--elev-1`) and `--border-default`; `data-glass` off falls back to `--bg-elev`.
- Pen and highlighter keep at least 3:1 against both a white slide and a dark image through the 1 px halo; the highlighter is translucent so the drawing underneath stays readable, and sits under the pen layer. **Measure** at both themes; if a pair fails, report it and the requirement (3:1 non-text) and do not change colours without a decision.
- Sizes: 1024x640 and 1600x1000, both themes, per the acceptance criteria below. 320 px reflow and browser zoom: not verified.
- Forced colours: the pane border and focus rings use system colours; ink strokes use `CanvasText` / `Highlight` in `forced-colors` (`@media (forced-colors: active)` rule).

## 9. Contract changes and ownership

Not done here (this change edits only this file). Needed before the ink build, in this order:

1. **types.ts** (shared contract, hot file: one claim): add the `ink` member to `OutputNoteAnchor`; `OUTPUT_INK_MAX_STROKES = 32`, `OUTPUT_INK_MAX_POINTS = 4096`; `AppearanceSettings.openOutputsBesideChat?: boolean`. Structured-clone safe (numbers and arrays).
2. **Main (Runtime)**: `outputs/notes.ts` sanitises the `ink` anchor (tool is `pen` or `highlighter`, 1..32 strokes, each at least 2 points, total at most 4,096, finite numbers clamped to 0..1, rounded to 3 decimals; otherwise `OutputsError`/refused with a plain sentence), `host/args.ts` validation, `outputs/revise.ts` renders it as words (tool, slide, bounding box in percent) in the request, `OUTPUT_NOTES_MAX` size review (at most about 4,096 x 2 numbers per ink note; check `outputs.json` growth), unit tests beside each module and `host/jsonRoundTrip.test.ts`. `normalizeAppearance` default for the new setting.
3. **Renderer**: the pieces in 10.

## 10. Build map (UI Engineer)

New components under `components/outputs/pane/`: `OutputPane.tsx` (shell, state, transitions, live region), `OutputPaneHeader.tsx`, `MarkTools.tsx`, `InkLayer.tsx`, `MarkDraft.tsx`, `MarksTray.tsx`, `AskTeamBar.tsx`, `PaneBanners.tsx` (stale and new-files strips), `useOutputPaneAutoOpen.ts`, `useOutputPaneWidth.ts`, `useInkTool.ts`. Styles `styles/output-pane.css` (imports tokens only), plus the `--mark-highlight` token.
New pure modules (unit tests beside them): `lib/outputPane.ts`, `lib/outputInk.ts`, `lib/outputMarks.ts`.
Existing, changed: `layout/CanvasFrame.tsx` (`FrameStage overlay`, `.frame-stage-overlay`), `LiveRunView.tsx` (mount pane, toolbar toggle, `useOutputPaneAutoOpen`), `RunOutputs.tsx` (list only, Show opens the pane), `RunDetailTabs.tsx` (tab unchanged; panel keeps `run-outputs-panel`), `OutputDetail.tsx` and `outputDetailContext.ts` (`surface: 'pane'`, widened `RegionTool`, `markMode`, draft in `guard()`), `RegionLayer.tsx` / `PanZoomSurface.tsx` / `SlideViewer.tsx` (mount `InkLayer`, `useRegionKeys` shapes), `NoteTools.tsx` (host selector), `NoteMarks` (ink pins), `lib/outputNotes.ts` (`anchorDescription` ink), `useOutputAnnouncements.ts` (`opened` suffix), `store/useAppStore.ts` (slice `outputPaneByChain: Record<chainKey, { open: boolean; shownId: string|null; closedByUser: boolean; newIds: string[]; lastAutoAt: number; engagedAt: number }>`, actions `openOutputPane(runId, id|null, { by })`, `closeOutputPane(runId, { by })`, `noteOutputPaneArrival`, applied from `handleEvent` beside the existing output branch), `settings/AppearanceSection.tsx` (the row), `lib/theme.ts` (no attribute; read through `currentAppearance`), `e2e/lib.mjs` if it needs a pane helper.

## 11. Acceptance criteria (e2e)

New `e2e/output-pane.mjs` (in e2e:free; mock data through `ORGAI_MOCK_SCRIPT`, the way `outputs-notes.mjs` does; wait with `settleMotion`), at **1024x640 and 1600x1000, dark and light**:

1. Auto-open: a live `output.created` in the run in view opens `output-pane` (`data-state=open`, `data-auto=true`) showing that output; `document.activeElement` is unchanged; with text typed in the composer and the caret placed, value, selectionStart and focus are identical after the arrival.
2. Geometry: the pane's rect is inside `.frame-stage`; it does not intersect `.frame-tray`, `.live-composer-region`, the dock (`run-dock`) or the toolbar; mode is `takeover` when the stage is under 560 px (width equals the stage), else `beside` with width in `[380, 680]`, at most `S - 200`. Record the measured widths in the report for each size and dock state (open, hidden, rail by setting a narrow window or the saved choice).
3. No composer shift: sample the composer textarea's `getBoundingClientRect()` and `scrollTop` every animation frame from the arrival through `data-state=open`; all samples equal. The stage's canvas rect is unchanged.
4. Burst: three outputs within 2 s open the pane on the first, keep it there, show `output-pane-new` "2 more files arrived", and `output-pane-new-show` opens the newest. After 5 s of quiet and no engagement, a fourth arrival switches the pane; with a mark draft present it does not (strip instead).
5. Closed by user: after Close, the next `output.created` does not open the pane, raises `output-pane-toggle-count`, and Show on a Files row opens it and clears the suppression; a following arrival then opens or queues per 2.2.
6. History and background: opening an ended run with outputs does not open the pane; an arrival for a run that is not in view changes no pane state of the viewed run; a `pdf` arrival does not open it.
7. Setting off (`setting-open-outputs-beside-chat`): arrivals do not open the pane; the announcement still says "Produced ...".
8. Chat run: no `output-pane-toggle`, no pane.
9. Motion: with `data-reduce-motion='on'`, `getComputedStyle(pane)` has `transitionDuration` at the token's 0.01 ms (or `transition: none`), no `transform`, and `opacity` 1 immediately after the arrival; no decorative element lingers. With motion on, during `opening` the computed `transitionProperty` lists only `transform` and `opacity`. Close removes the node after the transition (or at once reduced).
10. Tools per kind (a slide deck, an image, an SVG, a diagram, a markdown file, a docx, a sheet): the enabled set equals the 4.2 table; a disabled tool is focusable, has `data-disabled-reason`, and the reason is in `mark-tool-reason`.
11. Ink by pointer on an image (dispatch pointer events): a draft with `ink-stroke[data-draft=true]`, `mark-draft`; Keep creates a note whose anchor passes `fitsCaps` (checked through `outputs:notes`), appears as a `mark-row` with the `inkDescription` text, and `output-ink-pin`. The 33rd stroke is refused with the "mark is full" announcement; points over 4,096 are refused.
12. Keyboard: on a slide with Draw on, focus the viewport, Enter, arrows, Shift+arrows, Enter creates a draft; Tab reaches `mark-draft-text`; type and press Keep mark; Esc returns to Select, a second Esc closes the pane; all without a pointer. Highlight on markdown and sheets by Shift+arrows then Enter. Erase's hint points to the Marks list; Delete on a focused `mark-row` removes it.
13. Ask the team: with two kept marks, `ask-team` calls `outputs:revise` with `scope: 'notes'` and the two note ids and the run's id; the mock's default script answers; `marks-tray` shows them sent; the new version arrives and the pane follows or shows `output-pane-stale` per 5.4.
14. Refusals: a held run (open card), and a usage limit state, show `ask-team-refused` with the sentence and "Your marks are kept.", marks and request text unchanged, button enabled. "Go to the question" focuses the first decision button.
15. Close with a draft shows the "Keep this mark?" dialog; Cancel keeps pane and draft; Discard drops it; Keep creates the note. Leaving the run with a draft keeps a note.
16. Untrusted text: an output titled `<img src=x onerror=alert(1)>` and a note comment with `<b>` render as text; a title with hidden characters is written out.
17. A11y spot checks: pane region has a name; tool strip is one Tab stop; every control has a name; `output-pane-live` is the only `role=status` added by the pane; visible focus on every stop in both themes.
18. Unit tests: `paneWidth` / `paneMode` (the 560 and 200 rules), `decideAutoOpen` (every 2.1 condition, burst, closedByUser, engagement), `simplifyStroke`, `fitsCaps` (31/32/33 strokes, 4,096/4,097 points), `inkFromBox`, `inkDescription` grid words, `toolsFor` table, `askPlan` (direct, dialog, refused).

## 12. Open questions (with the default to build)

1. **Resize the stage or overlay it?** Default: overlay, no stage resize (keeps layout motion-free and the canvas steady). Cost: the covered part of the canvas is hidden and "Fit" fits the whole stage. Revisit if the owner wants the canvas to refit beside the pane (snap the stage after the transition ends, not animate).
2. **Empty comment.** `OutputNote.text` is 1..2000 characters, so a mark with no comment needs words. Default: renderer sends `MARK_DEFAULT_TEXT` ("Please look at the marked part."). Better: main allows empty text for an `ink` or highlight note. Needs the Runtime owner.
3. **What the agent receives for ink.** The agent cannot see strokes. Default: main words it (tool, slide, bounding box in percent, comment). Option: add `labels?: string[]` to the `ink` anchor (shape texts under the bounds, as `region` has) and/or attach a rendered image of the output with the marks. Not designed here; needs the contract owner and a size review.
4. **Leaving the run with an unkept draft.** Default: auto-keep as a note with the default text. Alternative: discard silently, or block with a dialog. A dialog on navigation has no existing framework.
5. **A global shortcut to open or close the pane.** Default: none (the toggle button and Esc). Check `SHORTCUTS` for a free chord before adding one.
6. **Visual checks I could not make from code.** Pen/highlighter contrast on arbitrary drawings in both themes, whether the glass blur is affordable over the Factory Floor canvas at 1600x1000, and the real stage widths (estimates above). Default: build with the halo and the static glass; the e2e records widths and a screenshot per case; if the blur costs frames, drop it for the pane only.
7. **Setting home.** Default: Settings > Appearance (precedent: sidebar activity dots, no main plumbing beyond normalise). If the owner wants a "Behaviour" pane later, move the row; the field name stays.
8. **Pause motion.** Default: the pane obeys `prefers-reduced-motion` and `data-reduce-motion` (which the global no-motion switch sets); the Factory Floor's own Pause motion control does not apply to it.
9. **Several windows or two runs in one project.** Pane state is per chain in one window. Default: no cross-window sync. Not driven.
10. **Pocket Office and Factory Floor as the stage.** Default: the overlay covers their right part like the canvas; the DOM people mirror (`aria-hidden` canvas plus native buttons) stays in tab order beside the pane. Not seen in a running app.

## 13. Not verified

Everything here is from reading code; nothing was built or run. In particular unverified: the stage widths and pane sizes at both window sizes, that the `FrameStage` overlay slot does not disturb `FrameStage`'s height contract (`stageShown()` reads `.frame-stage` clientHeight), pointer capture and coalesced events on the slide stage, ink contrast, screen-reader speech, Electron pointer-event behaviour with a pen or touch, macOS and Linux.

(Section 13 is the spec-time list; what was then built and checked is below.)

## Implementation notes (2026-12-04, renderer)

Built in the renderer only; the contract (ink anchor, caps, `openOutputsBesideChat`) was landed by the Runtime Lead first.

### Where things live

- `components/outputs/pane/`: `OutputPane.tsx` (shell, phases, width, takeover, focus, live region; `OutputPaneToggle`), `useOutputPaneAutoOpen.ts` (snapshot plus live arrivals), `PaneBanners.tsx` (stale and new-files strips), `openOutputPane.ts` (`openOutputInPane` for the transcript and RunMeta), `MarkTools.tsx`, `PaneMarksBar.tsx`, `MarkDraft.tsx`, `MarksTray.tsx`, `AskTeamBar.tsx`, `InkLayer.tsx`, `useInkTool.ts`.
- Pure: `lib/outputPane.ts` (`paneMode`, `paneWidth`, `paneWidthBounds`, `burstStep`, `decideAutoOpen`, copy), `lib/outputInk.ts`, `lib/outputMarks.ts`; `lib/outputNotes.ts` gained `inkBounds` and `inkWords` (the 4.7 grid words, used by `anchorDescription` for 'ink').
- `OutputDetail` takes `surface: 'pane'` and pane slots (`headEnd`, `toolsStart`, `markTools`, `banners`, `footer`), `announceTo`, `onContext`, `holdOnUpdate` / `onHeld`; the context (`outputDetailContext.ts`) gained `markMode`, `draft` and the widened `RegionTool`. `FrameStage` takes `overlay`. Store: `outputPaneByChain` with `openOutputPane`, `closeOutputPane`, `noteOutputPaneArrival` (memory only, cleaned on project delete). Styles: `output-pane.css`, `output-marks.css`, `output-ink.css`, token `--mark-highlight`.

### Deviations from the text above

- 3.2 / 4.6.3 / open question 2: no `MARK_DEFAULT_TEXT`. Main accepts empty text for a non-'whole' anchor and tells the agent the user marked without a comment, so Keep mark sends the trimmed comment, possibly ''.
- 4.4: the caps are the contract's `OUTPUT_NOTE_INK_STROKES_MAX` (32) and `OUTPUT_NOTE_INK_POINTS_MAX` (4096); points are rounded to `OUTPUT_NOTE_INK_DECIMALS` (4), not 3. Labels (open question 3): `labels` holds the shape texts under the strokes' bounding box, filled like region labels (diagrams and slides; images have none). A stroke shorter than 0.004 in total length is dropped as a tap. Starting ink with another tool or on another slide while a draft exists is refused ("Keep or discard the current mark first."). Erasing the last draft stroke says "Mark discarded.". Drafts draw at 0.85 opacity, not dashed.
- 4.1: the tool buttons and Close are plain `icon-btn` buttons, not `IconButton` (the wrapper has no `aria-pressed` / `aria-describedby`, and uses its label as the tooltip where Close needs "Close (Esc)"). In the pane, Add note stays beside the strip for text, docx and sheet kinds (Select then Add note, as the spec's Select row says); drawing kinds have only the strip.
- 2.6: the setting row sits in Appearance under "Panels and text", next to Activity dots (there is no "Run view" group).
- 2.2: the "N more files arrived" strip counts only previewable kinds; a pdf or other file raises the toggle count while the pane is closed (consistent with 2.1 rule 4) and is never offered by the strip's Show.
- 2.4: the visible status line clears after 8 s and clamps to two lines (it is spoken once through `output-pane-live`). In takeover the auto-open sentence is "Opened in place of the view. Press Tab from the toolbar to reach it, or Escape inside it to close it." (the stage is inert, so "Tab from the canvas" would be wrong). An automatic open never moves focus: in takeover with focus inside the stage (reading the conversation stage at 1024x640, say) the arrival only raises the toggle count instead of opening, because the stage going inert would drop that focus. When a window resize turns an open pane into takeover while focus is in the stage, focus moves to the pane heading and the pane says so (the user's resize, and focus would otherwise fall to the page).
- 3: the incoming body fade is built; the outgoing 80 ms fade is not. The detail is keyed by output id, so a cross-fade needs two bodies mounted at once (two previews, two notes fetches, two drawing viewports with pointer capture) for 80 ms; the incoming fade alone carries the change cue. Closing is a CSS transition with a 200 ms fallback timer; opening sets `data-entered` two frames after mount.
- 1.3 / 6.1: superseded by "Fix round" below (the first version, a 96 px preview floor with a shrinking bar, left the marks bar at zero height and under the tray at 1024x640 with a card open).
- 5.4: the stale banner is decided inside `OutputDetail` in the render that brings the new version (`holdOnUpdate`, an agent's version only, never the user's own save), so marks, drafts and Ask the team stay on the viewed version; reading the version afterwards was too late (Reviewer H1). The hold applies only while something would be lost by following: a draft, open notes on the viewed version, or the editor ("Unsent" in 5.4); focus or a chosen tool alone follow the new version ("Updated to version N."). A version answering a revise request this window sent for that output (pending in the store, or cleared in the last 10 s) is always followed: the user asked for it.
- 7: only the pane's own news (opened, updated, stale, removed) shows in the visible `output-pane-status`; mark, tool and send sentences from inside the detail are spoken through `output-pane-live` only, because a line appearing above the preview changes its height and refits a drawing while the user marks it (seen in `outputs-notes.mjs`: the diagram panned when "Area placed." appeared). The marks bar shows its own visible results (`mark-draft-error`, `ask-team-status`, `ask-team-refused`).
- 5.5 / open question 4: leaving the conversation (chain key change or unmount) with a draft keeps it as a note; a continuation in the same chain keeps the draft in place (Reviewer M4).
- 5.6: with no decision button in the tray, a run reported 'held' is sent to anyway, so main answers with its own sentence (the usage-limit case); with one, the held sentence and "Go to the question" (`runMenuAction('go-to-decision')`, the Ctrl+. handler) show.
- 1.2: History's "N outputs" still opens the Files tab, not the pane. Where no eligible pane is mounted, `openOutputInPane` falls back to the Files tab.
- Test ids added beyond 6.3: `mark-keep-dialog` (`mark-keep-keep|discard|cancel`), `pane-marks-bar`, `marks-tray-wrap`, `marks-tray-summary`, `marks-tray-empty`, `marks-tray-missing`, `marks-tray-error`, `mark-row-description`, `mark-row-comment`, `mark-row-sent`, `mark-row-remove-confirm`, `mark-draft-help`, `mark-tool-erase-hint`, `ask-team-bar`, `ask-team-problem`, `ask-team-choose`, `tool-hint`, `output-pane-empty-title`. Moved: in the pane the heading's test id is `output-pane-title` (its id stays `output-detail-heading`), Larger view is `output-pane-expand`, `output-live` is not mounted (`output-pane-live` instead). Removed: `run-output-back`, `run-output-stepbar`, `run-outputs[data-mode=detail|split]`.

### Fix round (2026-12-04, from `ux-review-outputs-pane.md`)

What changed in behaviour. Per finding, with the check that proves it, in the review's "Fix round" section.

- **Layout contract (H1, H2; replaces the 1.3 / 6.1 height text).** The pane is laid out inside the stage, above the tray (the stage box never extends under it; measured at 1024x640: stage 334 or 520 px, tray 186 px, pane bottom equals stage bottom). Inside, `.output-detail` is the one scroller (head, banners, tabs and tools, preview, marks bar). The preview keeps a floor of 120 px, 160 px while a mark card is open (`--pane-preview-floor`, `data-draft` on the detail), the marks bar is the scroller's last child, opaque and `position: sticky; bottom: 0`, at most 60% of the pane and never taller than the scroller (it scrolls inside itself on a stage squeezed to its 96 px grid floor). So the card's actions and Ask the team are inside the pane, visible and clickable at every stage height; on a short stage the column scrolls instead of squeezing a part to zero, and a new mark card scrolls the column to its end so the marked part and the card are on screen together. The pane is a size container (`container: output-pane / size`): at 460 px of pane height or less the provenance line goes (it is the line's title elsewhere) and the status line is one line.
- **Compact mark card (H2).** Description on one line, then the comment field (one line, three while focused or filled), Discard and Keep mark on the same row (about 62 px; was about 152). The label "Comment (optional)" is spoken text, the placeholder shows it.
- **One request row (H1, H2).** The Marks toggle, the request field (one line, label "Add a request (optional)" spoken, placeholder shows it) and Ask the team are one row; result lines (sent, refusal, the count caption) are above the row, so a result never moves it; the Marks list is under the row. The count caption "3 marks ready to send." is visible when the pane is 560 px high or more and spoken text below that. The Marks list's largest height is measured in `PaneMarksBar` (`lib/outputMarks.ts` `listRoom`): the preview keeps its floor first, the list takes what is left, never under one row (56 px) while shown, and in a pane too short for a row beside the card and the request row it says "No room for the list in this short pane." (`marks-tray-no-room`) instead of shrinking to 0.
- **Tab order** is now: mark card, Marks toggle, request field, Ask the team, Marks rows (6.4 had toggle, rows, request, Ask). It follows the on-screen order (the list sits under the row); `aria-controls` still ties the toggle to the list.
- **Refusal (M5).** One compact block above the request row: the sentence with "Your marks are kept." and, for a held run, "Go to the question" as a secondary button beside it (`ask-team-goto`; likewise `ask-team-choose`). `ask-team-refused` holds both, the sentence is `ask-team-refused-text`. The request row does not move when it appears.
- **Ask the team with an unkept draft (M6).** The draft is kept as a note first (the same call as Keep mark, comment trimmed) and goes with the kept marks; the count and the button name include it ("Ask the team about 3 marks"), and the status sentence says "Sent to the team, with the mark you had not kept yet. They will answer in this conversation." If keeping fails, nothing is sent ("Could not keep this mark. Try again. Nothing was sent.") and the draft stays; a refused send keeps the marks, so the draft is then a kept note ("Your marks are kept." is true).
- **What "N of M" means (M3, M4).** The stepper and Alt+Left / Alt+Right walk the files in arrival order, oldest first (`lib/outputPane.ts` `inArrivalOrder`, by `createdAt`, the first index write). "1 of 5" is the file made first, "5 of 5" the newest; Previous goes to the older file, Next to the newer. The "N more files arrived" strip counts the files that came after the one shown (previewable kinds), so the first file of a burst opens as "1 of 5" with "4 more files arrived". The project tab's stepper (`OutputsView`) is unchanged (newest first).
- **Auto-switch (M3).** After the first automatic open of a burst, later arrivals only raise the strip (as before). A later burst switches the pane by itself only when the person has not touched it since it opened: a pointer press or real pointer movement inside it, the wheel, a key press, or focus inside it counts (`touched` in `OutputPane`, reset each time the pane goes from closed to open); a scroll the app does itself, and a pointer that only rests where the pane appeared, do not. The old engagement rules (focus in the last 20 s, a tool on, a draft or unsent marks, an older version, the editor) still apply on top. Open: a person who only reads, without moving the pointer or pressing a key, still gets the next burst's file; the strip is the only cue then (the toggle count is not raised).
- **Drag on a sheet or CSV (M2).** A mouse drag from one cell to another selects the cell range between them (same `cells` anchor as Shift+Arrow); with Highlight on it opens the draft on release. Native text selection is switched off while the button is down (`data-dragging` on the grid, `useGridNotes` in `SheetView.tsx`), so a drag never selects unrelated text; a click, Shift+click and the keyboard work as before. Touch and pen are not handled (pointer type touch keeps scrolling).
- **Close by mouse (M7).** The control that opened the pane is recorded only when the pane goes from closed to open (a step inside the open pane, such as Next, remounts the detail and left the page body recorded, so Close returned focus to the body). Close picks the first target that is on screen and not inert (the opener, the toggle, the Files tab), moves focus there before the pane unmounts, and re-checks two frames later.
- **Dimmed tool reason (M8).** The reason is drawn under the strip on hover and focus (`mark-tool-tip`, `aria-hidden`; the same sentence stays the description for speech), inside the pane, with no animation, and Escape hides it before it does anything else. The native `title` is now only on enabled tools.
- **Step focus, as an e2e must read it.** A pointer step remounts the detail, so focus is on the page body until `OutputPane.show` puts it back on the button two animation frames later (observed 2026-12-04, local probe: body for about 3 ms to one frame); a check waits for the button, it does not sample at once. A decision card that arrives later (the mock's report asks to edit a file about 6 s into a `[mock:outputs]` run) takes focus when it mounts (`DecisionCard`, by design), so `e2e/outputs.mjs` lets the run reach its waiting state before the first size's step check.
- Test ids added: `mark-tool-tip`, `marks-tray-no-room`, `ask-team-row`, `ask-team-refused-text`. `marks-tray-head` is gone (the toggle and the caption are separate).
- Files: `pane/PaneMarksBar.tsx` (measures the room), `pane/MarksTray.tsx` (now `MarksToggle`, `MarksSummary`, `MarksList`), `pane/AskTeamBar.tsx` (the row, M5, M6), `pane/MarkDraft.tsx`, `pane/MarkTools.tsx`, `pane/OutputPane.tsx`, `OutputDetail.tsx` (`keepDraft` returns the note, `data-draft`), `SheetView.tsx` and `TextPreview.tsx` (drag), `lib/outputPane.ts`, `lib/outputMarks.ts`, `styles/output-pane.css`, `styles/output-marks.css`.
- Still open (Lows from the review, not touched): L1 (Larger view looks like a seventh tool), L2 (tool choice persists across files), L3 (Esc to Select speaks only through the live region), L4 (a refused tool change says nothing visible), L5 (the drawing hint covers the first rows of the artwork), L8 (three names for the file list), L9 (stale provenance banner), L10 (the setting is far down Appearance), L11 (Files rows show no "Show"), L12 (position count changed, not reproduced; the new arrival order may explain part of it). Fixed as one-liners: L6 (a pane for a pdf or other file says "This file cannot be marked here."), L7 is not fixed (the empty line under an open list still repeats the summary).
- Not mine, still open: M1 (the transcript shows the composed request as the user's message; main-process behaviour).

### Checks

- Unit: `lib/outputPane.test.ts` (560 / 200 rules, drag bounds, bursts, every `decideAutoOpen` branch), `lib/outputInk.test.ts`, `lib/outputMarks.test.ts`, `styles/tokens.test.ts` (`--mark-highlight` in every theme); the renderer suite passes.
- e2e (Windows, mock adapter): `outputs.mjs`, `outputs-notes.mjs` (region notes now through the strip and mark card), `outputs-slides.mjs`, `outputs-versions.mjs` pass at 1024x640 and 1600x1000 in both themes; `outputs-pane.mjs` covers section 11 (results and measured widths in its log; see the agent notes).
- `outputs-pane.mjs` is NOT in `e2e:free` or the selector yet (run it with `npm run e2e:outputs-pane`). On the publish branch three full local runs each passed about 1,240 checks and failed one different timing-sensitive check: the Ask the team status line cleared by the mock's fast answer between polls (now recorded from before the click), and the opening sentence after a window resize (see next line). Open: harden the remaining single-sample reads, then add it to the chain and the `OUTPUTS` group in `scripts/e2e-select.mjs`.
- Open (Low, seen once by that script at 1024x640 right after the window shrank from 1600x1000): the stage measured under 560 px for the first frame, so the pane opened in takeover and settled beside, but `output-pane-status` kept "Opened in place of the view...". The sentence should follow the mode the pane settles in.
- Reviewer: one High (H1, stale banner) and four Mediums (M1 focus on remount, M2 focus lost at takeover, M3 unmeasured stage, M4 duplicate auto-kept note) fixed and rechecked (not blocked); recheck Lows (a) state instead of a ref for the held version, (c) the takeover sentence and (d) no automatic open that would move focus are fixed; open Lows: L2 (a run switch to another chain shows that chain's newest file during the 200 ms close), L5 (no keyboard path to erase part of a draft; Discard or Remove drop the whole mark, as specified), L6 (covered controls stay in the Tab order in beside mode, open question 10), L7 (Ask the team's held check queries `.frame-tray button` document-wide).

### Still unverified

Highlighter and pen contrast on real drawings in both themes (`--mark-highlight` is `rgb(255 214 64 / 0.4)` dark, `rgb(255 196 0 / 0.45)` light, not measured), screen-reader speech, a real pen or touch, the glass blur's cost over the Factory Floor, macOS and Linux.

## Per-kind looks, structure and resizing (2026-12-10)

Request: the pane beside the chat and the Outputs tab detail look like one cluster; they must be better structured, responsive, resizable, and each document type must look like its application (markdown as markdown, Word as a page, Excel as a grid). Built 2026-12-10; what differs from this text is in "Implementation notes (2026-12-10)" at the end. Tokens below are real names from `styles/tokens.css`; a missing one is marked NEW and goes in every theme block (dark, light, system) with a `tokens.test.ts` entry.

### 0. Decisions fixed by the UI Lead (not reopened)

- `.output-preview` carries `data-look` = `markdown | code | page | sheet | slides | svg | image | diagram | none` (markdown kind: markdown; text and json: code; docx: page; xlsx and csv: sheet; mermaid: diagram; pptx: slides; svg, image: themselves; anything else: none). Per-kind CSS keys off it, not off a kind class.
- New files `styles/outputs-text.css` (markdown and code looks), `outputs-document.css` (page), `outputs-sheet.css` (grid and workbook tabs), each imported by its component; `outputs-preview.css` keeps only the shared frame rules (`.output-preview`, lead/note/problem lines, `.output-toolbar`, `.output-scroll`, `.output-image`). Rules for moved selectors are deleted from `outputs-preview.css` in the same change.
- Word in the dark theme is a dark paper, not a white page: `--surface-2` fill, `1px solid var(--border-default)`, `box-shadow: var(--elev-2)`, on a `--surface-0` backdrop. Why: note marks, the highlighter (`--mark-highlight`), block cursor and ink were measured against dark surfaces; a white page would re-open every contrast pair. Light theme: the same tokens give a white `--surface-2` (`#ffffff`) sheet on `--surface-0` (`#f4f5f9`), which reads as paper. Pairs to measure for 4.5:1 text, both themes, glass on and off: `--text-primary` on `--surface-2`; `--text-secondary` on `--surface-2` (captions, page-break label); `--accent-text` on `--surface-2` (links); `--text-primary` on `--code-bg`; `--text-secondary` on `--surface-3` (sheet header band and gutter); `--text-primary` on `--surface-1` (sheet cells); `--text-primary` on `--surface-2` with `--mark-highlight` over it (3:1 non-text for the mark itself). Report failures with the pair; do not retune colours without a decision.
- CSV opens like Excel opens a CSV: column letters A, B, C in the sticky header band, a row-number gutter, the file's first row shown as row 1 in bold (still grid row r=0 for keyboard and notes; the letters band is presentational and not a grid row). A cell is right-aligned when `looksNumeric(text)` (pure, `lib/outputPreview.ts`: trim; optional sign, currency symbol `$ EUR GBP` style single leading or trailing symbol, thousands commas, one decimal point, optional trailing `%`, optional exponent; also parenthesised negatives; not dates, not an empty string, not "NaN"/"Infinity").
- Sheet tabs move below the grid (workbook look); same `Tabs` component, keyboard model and test ids.
- Resize: the pane's left-edge handle (`output-pane-resize`, shared `ResizeHandle`) shows in every beside mode (it hid under 900 px of run body, which includes 1100x720); takeover (stage under 560 px) has no handle. A visible grip: a pill 4 px wide by 32 px tall (`--radius-full`) centred on the handle's edge, `--border-strong` at rest, `--accent` on hover, `:focus-visible` and while dragging. Same grip on the Outputs tab's `side-panel-resize`. Keys unchanged: `orgai.outputPane.width` (clamped [320, stage - 200]) and `orgai.sidePanelW.outputs` (min 280); arrows 16 px, Shift bigger, Home/End, Enter or double-click resets.
- No dependency, raw colour, CSP change or HTML injection; previews stay React elements. Slides, SVG, image and diagram get framing and spacing only.

### 1. Region structure (both surfaces)

Order inside `.output-detail` (the one scroller in the pane, per the Fix round; on the Outputs tab the `SidePanel` body): 1 header, 2 toolbar row, 3 banners and notes, 4 document region, 5 marks bar (pane only, sticky bottom, unchanged).

- Header (`.output-detail-head`): one row, `padding: var(--space-3) var(--space-4)`, gap `--space-2`: kind icon (`--icon-md`, `--text-tertiary`), title (`.output-detail-heading`, `--text-title-sm`, semibold, one line with ellipsis, `min-width: 0`), kind chip (the shared `Badge`, `--text-caption`), version text (`--text-caption`, `--text-secondary`, tabular), then Close / Larger view at the end. The provenance line (`.output-detail-line`) is a second row under the title in `--text-caption` `--text-tertiary`. Hairline below the header: `border-bottom: 1px solid var(--border-subtle)`.
- Toolbar row (`.output-detail-toolbar` and `.output-detail-bar`): its own row under the header, `padding: var(--space-2) var(--space-4)`, gap `--space-2`, wraps (`flex-wrap: wrap`), background `--surface-1`, hairline below (`--border-subtle`). Groups separated by a 1 px by 16 px divider (`--border-default`), not by extra gaps: navigation (stepper, versions) then edit/save then tools.
- Banners and notes (`.output-notes`, `.output-notes-head`, pane banners): sit between toolbar and document, `padding: var(--space-2) var(--space-4)`, `--accent-faint` background for a strip (stale, new files), `--surface-1` for the notes list, hairline below; when empty the region renders nothing (no empty box, no height). The notes list scrolls inside the detail scroller (no inner scroller) except `.output-notes-list` capped at `max-height: 30%` of the container and `overflow: auto`.
- Document region (`.output-preview`): the stage the content sits on. Background `--surface-0` for page and sheet looks (backdrop), `--surface-1` for markdown and code (reading surface), `padding: 0` on the frame; each look sets its own inner padding. It takes the remaining height (`flex: 1 1 auto`), floor 120 px in the pane (existing `--pane-preview-floor`), 200 px on the tab (existing).
- Which region scrolls: pane = `.output-detail` scrolls as a column (unchanged contract); the document scrolls inside its own `.output-scroll` (focusable, existing ring) so header and toolbar stay put via `position: sticky; top: 0` only where the Fix round already does it. Rule: exactly one vertical scroller per document (`.output-scroll`), header and toolbar never inside it. The Outputs tab uses the same document scroller; the notes strip is not sticky.
- Selectors that change (shell engineer): `.output-detail` gets `container: output-detail / inline-size` (the one container both surfaces share for the queries below; do not query `output-pane` for widths, it is a size container for height rules), `.output-detail-head`, `.output-detail-line`, `.output-detail-toolbar`, `.output-detail-bar` (outputs.css), `.output-notes*`, and the pane slot rules in `output-pane.css`. Test ids unchanged.

### 2. Looks

Common: reading surfaces use `border: 1px solid var(--glass-line, var(--border-default))`, `border-radius: var(--radius-md)` (the frame gap to the region edge is `--space-3`, so the surface floats slightly inside the detail on pane and tab alike); with `data-glass` off, `--glass-line`/`--glass-strong` fall back to `--border-default`/`--surface-1`.

**markdown** (`data-look='markdown'`, `.output-md`): measure `max-width: 72ch`, centred (`margin-inline: auto`) in the scroller, `padding: var(--space-6) var(--space-6)`. Body `--text-body` / `--text-body-lh`, `--text-primary`. Paragraph and list margins `0 0 var(--space-3)`. Headings (semibold, `--text-primary`, `margin: var(--space-6) 0 var(--space-2)`, first child margin-top 0): h1 `--text-title-lg` (20/28) with a `1px solid var(--border-subtle)` rule under it and `padding-bottom: var(--space-2)`; h2 `--text-title` (16/24); h3 `--text-title-sm` (14/20); h4 `--text-body` semibold; h5 `--text-body` semibold `--text-secondary`; h6 `--text-small` semibold `--text-secondary`. Lists: `padding-left: var(--space-6)`, item gap `--space-1`, nested lists no extra margin; task-list checkboxes are disabled native inputs. Blockquote: `border-left: 3px solid var(--accent-border)`, `padding: var(--space-1) var(--space-4)`, `--text-secondary`, `background: var(--accent-faint)`. Inline code: `--font-mono`, `--text-mono`, `--code-bg`, `padding: 0 var(--space-1h)`, `--radius-xs`. Fenced code: block `--code-bg`, `1px solid var(--border-subtle)`, `--radius-sm`, `padding: var(--space-3)`, `overflow-x: auto` inside the block only, no wrap. Tables: `border-collapse: collapse`, wrapped in an `overflow-x: auto` block, header cells `--surface-3`, semibold, `1px solid var(--border-default)` on every cell, `padding: var(--space-1) var(--space-3)`, zebra `--surface-2` on even rows, numbers not aligned (markdown carries alignment attributes; honour `text-align` from the rendered cell). `hr`: `1px solid var(--border-default)`, margin `var(--space-6) 0`. Links: `--accent-text`, underline, focus ring `--focus-ring` 2 px offset 2. Images: `max-width: 100%`, `--radius-sm`.

**code** (`data-look='code'`, `.output-pre`): `--font-mono`, `--text-mono` / `--text-mono-lh`, background `--code-bg`, `tab-size: 2`. Line gutter: yes. A CSS counter on `.output-pre` increments per `[data-line]` span; `[data-line]::before { content: counter(line); display: inline-block; width: 4ch; margin-right: var(--space-3); padding-right: var(--space-2); text-align: right; color: var(--text-tertiary); user-select: none; border-right: 1px solid var(--border-subtle) }` (gutter is not copied and not read by assistive tech: `content` counters are announced by some readers, so the counter text uses `content: counter(line) / ''`; engineers confirm the alt syntax works in the shipped Chromium, else fall back to plain content). No wrap by default: `white-space: pre`, `overflow-x: auto` on `.output-scroll` (the whole block scrolls horizontally, the gutter scrolls with it and is `position: sticky; left: 0` with `--code-bg`); json is the same. `padding: var(--space-3) var(--space-4)`. A note-marked line keeps its existing mark styling above the gutter. Width of the gutter grows with digits: `min-width: 4ch` and `min-width: 5ch` above 9,999 lines (set via a `data-digits` on `.output-pre`, from the line count).

**page** (`data-look='page'`, `.output-doc`, `.output-doc-body`): the backdrop is `.output-scroll` with `--surface-0` background and `padding: var(--space-6) var(--space-4)`. The sheet is `.output-doc-body`: `max-width: 816px` (Letter at 96 dpi), `width: 100%`, centred, `min-height: 40%` of the scroller (so a short note still reads as a page), `background: var(--surface-2)`, `border: 1px solid var(--border-default)`, `box-shadow: var(--elev-2)`, `border-radius: var(--radius-xs)`, `color: var(--text-primary)`. Margins (padding) shrink with the container: `clamp(var(--space-4), 8cqw, 72px)` inline, `clamp(var(--space-4), 6cqw, 64px)` block (cqw of `output-detail`). Body type: `--font-sans` (no serif), `--text-body` / `--text-body-lh`, paragraph margin `0 0 var(--space-3)`, `max-width: none` (the page width is the measure). Document type scale: Title style (class from the converter) `--text-display`; h1 `--text-title-lg`, h2 `--text-title`, h3 `--text-title-sm`, h4 to h6 `--text-body` semibold; headings margin `var(--space-6) 0 var(--space-2)`; first heading margin-top 0. Lists keep indent `--space-6`. Tables: `.output-doc-table` full-width, `border-collapse: collapse`, `1px solid var(--border-default)` cells, header `--surface-3` semibold, no zebra (Word tables are plain), `table-layout: fixed` under 560 px container width with `overflow-wrap: anywhere`. Page break: the existing dashed rule with its label. Inline images `max-width: 100%`. No horizontal scroll on `.output-doc-body` at any width (`overflow-wrap: anywhere`, wide tables wrap in `.output-doc-table-wrap` with its own `overflow-x: auto`, code blocks scroll inside themselves). Selection and note marks use the existing `[data-block]` wrappers (`display: contents` stays).

**sheet** (`data-look='sheet'`, `.output-sheet-table`, `.output-csv-table`): grid lines `1px solid var(--border-default)` on right and bottom of every cell (stronger than today's `--border-subtle`, which vanishes on `--surface-1`). Header band (column letters): `--surface-3`, `--text-secondary`, semibold, centred, `height: var(--control-sm)`, sticky `top: 0`, `z-index: var(--z-sticky)`. Row gutter: `--surface-3`, `--text-secondary`, regular, right aligned, `padding-inline: var(--space-2)`, `min-width: 40px`, sticky `left: 0`, `z-index: calc(var(--z-sticky) - 1)` (below the band so the band wins when crossing); corner: sticky both, `z-index: calc(var(--z-sticky) + 1)`, `--surface-3`. Header band and gutter hairline: `border-color: var(--border-strong)` on the edge facing the cells. Cells: `--surface-1`, no zebra (Excel has none), `--text-primary`, `--text-small`, `padding: var(--space-0h) var(--space-2)`, `height: 24px` (compact grid, rows are visually 24 px at default density), `white-space: nowrap`, ellipsis, tabular numbers. Columns: min 64 px, max 320 px, default `width: auto`; the table is `width: max-content; min-width: 100%`. Numeric cells right-aligned (`[data-num]`, set from `looksNumeric`; xlsx numeric types keep their own `data-num`); text left; booleans and errors centred. CSV first row: row 1, `font-weight: var(--weight-semibold)`, and a `--border-strong` bottom line (it is not a `thead` for grid purposes; markup may use `<tr data-row-head>`). Active cell: `outline: 2px solid var(--accent)`, `outline-offset: -2px`; range: `--accent-soft` fill with a `--accent` border on the outer edge; cell with a note: existing mark (corner triangle in `--mark-highlight` or `--accent-border`; keep what ships); all retained. Header cell of the active column and gutter cell of the active row get `--accent-soft` over `--surface-3`. Workbook tabs below the grid: `Tabs` rendered after `.output-scroll` in `.output-sheets`, in a footer strip `--surface-3`, `border-top: 1px solid var(--border-strong)`, `padding: 0 var(--space-2)`, `min-height: var(--control-md)`; the active tab is `--surface-1`, semibold, a 2 px `--accent` top edge; inactive tabs `--text-secondary`; the strip scrolls horizontally inside itself (`overflow-x: auto`, no wrap) when sheets are many. The tab strip is outside the scroller so it never scrolls away.

**slides, svg, image, diagram** (framing only): the viewport gets `background: var(--surface-0)`, `border: 1px solid var(--border-default)`, `border-radius: var(--radius-md)`, `padding: var(--space-3)` around the art (not inside the pan/zoom surface), a slide keeps its aspect ratio with `--elev-1` under it, and the slide thumbnails/stepper row sits under it with `--space-2` gap and `--text-caption` counter. No colour changes inside the art; the transparent-image checker rule (`.output-image` `--surface-0`) stays. Their existing viewer CSS (`outputs-diagram.css`, slide CSS) keeps layout; shell engineer adds only the frame.

### 3. Responsive (container `output-detail`, inline size)

Width ranges to check: pane 320 up to stage - 200; at 1100x720 the stage is about 540 to 640 px so the pane ranges 320 to roughly 420 and takes over under 560; at 1600x1000 the pane ranges 320 to roughly 900. The Outputs tab panel is container `side` and holds `.output-detail`, so the same queries apply (panel min 280). Queries are `@container output-detail (...)`; the `.output-pane` height rule (460 px) is unchanged.

- Under 480 px: header title wraps to at most two lines (`-webkit-line-clamp: 2`), the kind chip and version go to the provenance row; toolbar buttons keep icons and drop labels to `aria-label` plus tooltip (labels stay as visually hidden text); stepper shows "2 / 5" only; page padding clamps to `--space-4`; markdown padding `--space-4`; code gutter stays (it is 4ch).
- Under 400 px: the toolbar never scrolls sideways; its groups wrap onto two rows; the notes strip wraps; sheet gutter min width 32 px, header band 24 px.
- Under 320 px (tab panel at its 280 min): page margins `--space-3`; tables in page/markdown scroll inside their own wrapper; header icon hidden; the row of tabs under the grid scrolls.
- 480 to 719 px: as designed in section 2; page margins 8cqw (about 38 to 57 px); sheet columns default.
- 720 px and up: page and markdown centred with the backdrop visible at the sides; sheet fills; the header chip shows its text.
- Run body under 900 px: the existing dock rules apply (dock open, hidden or rail); the pane in beside mode keeps its handle; takeover under a 560 px stage fills the stage with no handle.
- Resize while previewing: the pane and tab re-flow live; the Fix round's `listRoom` and sticky marks bar continue to work; nothing remounts the preview during a drag (width is a CSS variable on the pane; no `key` change). During drag set `user-select: none` and `pointer-events: none` on `.output-preview` so the drag is not eaten by iframes or text selection.

### 4. Themes and modes

- Dark and light: all colours are tokens listed above; the page's dark paper is a deliberate choice (section 0). `data-glass` on: reading surfaces use `--glass-strong`/`--glass-line` only where today's `.output-scroll` does; page and sheet use opaque `--surface-*` always (grid legibility must not depend on blur). `data-glass` off: opaque everywhere.
- `data-text-size`: type uses the tokens, which the attribute rescales; px values in this section are default size. Grid row height uses `calc(var(--text-small-lh) + var(--space-1h))` rather than a fixed 24 px so it scales; page margins and the 72ch measure scale with the font. `data-density`: all `--space-*` shrink or grow with the attribute (`tokens.css` 1500 block); no density-specific rule is added.
- `forced-colors: active`: grid lines, header band and gutter edges use `CanvasText`; page border `CanvasText`; code gutter divider `GrayText`; active cell `outline: 2px solid Highlight`; range fill off, border `Highlight`; tab strip active tab `Highlight` top edge; the resize grip is `ButtonText` at rest and `Highlight` on hover, focus and drag. Shadows are dropped (`box-shadow: none`).
- Reduced motion and Pause motion: no new motion in this change (no transitions or animations are added; the grip colour change is instant, `transition: none`). Existing pane open/close transitions are untouched.
- Print is out of scope.

### 5. Resize grips (UI Lead)

`ResizeHandle` keeps its hit area (existing width, at least 8 px) and gets a `::after` pill 4 by 32 px, centred, `background: var(--border-strong)`, `--radius-full`; `:hover`, `:focus-visible`, `[data-dragging='true']`: `background: var(--accent)` and the handle shows a `col-resize` cursor over the full edge. `:focus-visible` also draws the standard `--focus-ring` outline around the handle strip. The handle keeps `role='separator'`, `aria-orientation='vertical'`, `aria-valuenow/min/max`, label "Resize preview" (pane) and "Resize panel" (tab). In `OutputPane`, the hide-under-900 rule is removed; handle absent only when `mode === 'takeover'`.

### 6. Build map

- Text engineer: `components/outputs/TextPreview.tsx` (sets markup only: `data-line` spans keep, CSV rows get column letters band, gutter cell, `data-num`, first-row marker; no inline styles), `styles/outputs-text.css`, `lib/outputPreview.ts` `looksNumeric` plus `lib/outputPreview.test.ts` (cases: `1,234.50`, `-3`, `(12)`, `$5`, `5%`, `1e6`, `12 ` padded, `1.2.3` false, `2026-12-10` false, ``, `abc`, `NaN` false, `007` true). Also markup for `.output-csv-table` handed to the sheet engineer's CSS.
- Document engineer: `DocumentView.tsx`, `styles/outputs-document.css` (page, backdrop, margins by `cqw`, document scale, tables). Moves the `.output-doc-*` rules out of `outputs-preview.css`.
- Sheet engineer: `SheetView.tsx` (tab strip after the grid, `Tabs` unchanged), `styles/outputs-sheet.css` (grid, band, gutter, active/range/noted, tabs strip; also `.output-csv-table`). Moves `.output-sheet-*` rules out of `outputs-preview.css`.
- Shell engineer: `OutputDetail.tsx` (region order, `container` on `.output-detail`, header wrap), `views/OutputsView.tsx`, `styles/outputs.css`, `styles/outputs-view.css` (except `.resize-handle` lines), `styles/output-pane.css` (except resize and container lines), slides/diagram frame in their CSS, region dividers, banner strips, the `@container output-detail` rules of section 3.
- UI Lead: `OutputPreview.tsx` (`data-look`), `pane/OutputPane.tsx` and `lib/outputPane.ts` (handle in every beside mode, width clamp unchanged, `lib/outputPane.test.ts` for the no-hide rule), grip CSS in `layout.css` (`.resize-handle`) used by `ResizeHandle` and `side-panel-resize`, `styles/tokens.test.ts` if any token is added (none planned: NEW tokens none).
- Conflict rule: `outputs-preview.css` is edited by each engineer only to delete their own moved block; the Lead lands `data-look` first.

### 7. Acceptance checks (e2e-observable; extend `outputs.mjs`, `outputs-notes.mjs`, `outputs-pane.mjs`, `outputs-slides.mjs`)

1. `data-look` per kind on `.output-preview`: markdown file `markdown`, `.txt` and `.json` `code`, docx `page`, xlsx and csv `sheet`, mermaid `diagram`, svg `svg`, image `image`, a deck `slides`.
2. Markdown: `.output-md` computed `max-width` resolves to 72ch (width in px at most the 72ch resolution plus padding); h1 font size exceeds h2, h2 exceeds h3; a fenced block has `overflow-x: auto` and the scroller's `scrollWidth` equals its `clientWidth` at 320 px pane.
3. Code: the first `[data-line]` pseudo gutter exists (`getComputedStyle(el, '::before').content` is not `none`), `user-select` is `none`; selecting all and reading `window.getSelection().toString()` contains no line numbers.
4. Page: `.output-doc-body` rect width is at most 816 px; at a 320 px pane `scrollWidth <= clientWidth` for `.output-doc-body` (no horizontal scroll); computed background differs from the backdrop's; in dark the page's background is `--surface-2` (not white); padding-inline at 320 px is 16 px and at 800 px is above 40 px.
5. Sheet: header band cell `position: sticky` with `top: 0` offset (scroll the grid 200 px down; the band's `getBoundingClientRect().top` equals the scroller's top); the gutter's `left` offset holds after horizontal scroll; the corner's z-index exceeds both; numeric cells have `text-align: right`; the workbook tab strip's top is at or below the grid's bottom (`tabs.top >= grid.bottom`) and a keyboard Arrow/Home/End on tabs still changes sheet (existing test ids); for a CSV, row 1 is bold, band shows A, B, C, and the first data cell still reports `r=0` in a note anchor.
6. Resize: at 1100x720 with a beside pane `output-pane-resize` is present and visible (rect width at least 8 px, grip pseudo content present); drag by 80 px changes the width by 80 within [320, stage - 200]; ArrowLeft grows 16 px, Home/End go to the bounds, Enter and double-click reset; the width persists across a reload (`orgai.outputPane.width`); takeover (a stage under 560 px) has no handle; `side-panel-resize` has the grip and keeps `orgai.sidePanelW.outputs`; the preview did not remount during the drag (same element reference).
7. Responsive: at pane widths 320, 420, 480, 640 and 900: no horizontal scroll on `.output-detail`; header height at most two rows; toolbar labels hidden under 480 px but every button still has an accessible name; no control overflows its container.
8. Sizes and themes: 1024x640, 1100x720 and 1600x1000, dark and light, glass on and off; a `forced-colors` emulation check for the grid line and page border colours.
9. Contrast: the pairs in section 0 recorded by a script (computed colours and ratio) and listed in the report.

### 8. Not verified

From code reading only: that `content: counter(line) / ''` works in the shipped Chromium; real stage widths at 1100x720; that the Fix round's marks bar still sticks with the new region order; contrast of the pairs listed (not measured); screen-reader behaviour of the gutters and the tabs strip; Word fidelity (tracked changes, headers and footers, columns are not shown; the converter's HTML subset sets what can be styled).
