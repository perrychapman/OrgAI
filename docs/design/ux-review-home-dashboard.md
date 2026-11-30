# UX review: project Home as a dashboard with a docked new-run box

Reviewer: UX Researcher. Build: dev merge c0d12e33 (commit 16e9b78b), built with `npm run build` in this worktree.
How it ran: `ORGAI_MOCK=1`, throwaway data dirs (e2e `launch()`), window content size set in the main process to 1600x1000 and
1024x640, dark and light through the Appearance setting, mouse first, then one keyboard-only pass at 1024x640 dark.
Compared with: `docs/design/ui-overhaul/impl-project-home.md` "Dashboard layout (2026-11-30)" and the owner's request.
Shots and scripts: `e2e/shots/ux/home-dashboard/` (gitignored; `walk.mjs`, `walk2.mjs`, `metrics.txt`, `walk2.txt`).
Projects walked: "Code Demo" (code) and "Acme Audit" (engagement), each nearly empty, then with 2 runs (one that produced 5 files, one
waiting on 2 permission decisions), 2 to-dos and 1 schedule. Run names ending "mockfatigue" are the mock marker, not a product bug.

## Verdict: MET, with gaps

The owner's request is met in substance. Home is a grid of tiles in one scroll region with the new-run box docked at the bottom and
never scrolling away; the box takes pasted images (thumbnails, remove buttons), Start opens New run with the text and images
and starts nothing (runs started stayed 0); the draft survives going back to Home. The weak points are about a dashboard's job:
on a code project the "what waits on me" answer is a one-line mention inside "running now" with no action, empty and sparse states
leave large dead areas (esp. 1600x1000), and nothing tells you that an image paste worked beyond the thumbnail.
No Blocker. No High.

## Findings

### Medium

**M1. Code Home does not show what waits on you as its own tile, and the lead tile has no Review action.**
Shots: `code-full-1600-dark.png`, `code-full-1024-light.png`. Steps: code project with a run waiting on 2 decisions, open Home.
The lead tile "running now" shows the title and `1 waiting on you · <$0.01` (the second waiting run is not shown at all) and ~200 px of
empty tile. The engagement Home has a proper "Waiting on you / 2 decisions" tile with a Review button per decision (`eng-full-1600-dark.png`),
so the two Homes answer the owner's first question differently. A user on a code project has to notice a coloured sentence, press Open
and find the card. Fix: give code Home the same "Waiting on you" tile (figure, up to 3 decisions with Review) and make "running now"
list every live run, or at least add a Review button to the lead tile. Copy: `2 decisions` / `Review`.

**M2. Empty and near-empty Home leave most of the screen blank; the first tile is not the most useful one.**
Shots: `code-empty-1600-dark.png`, `code-empty-1024-light.png`, `eng-empty-1600-light.png`. Steps: new project, open Home.
Code, nothing run: four small tiles in the top 40 percent, then ~450 px of empty grid (the dotted background) at 1600x1000. First tile is
"spend this month: No spend yet", which says nothing useful for a new project, ahead of health and team. Engagement, nothing run: "How to begin"
is a wall of an intro paragraph plus four step rows with four buttons, beside two tall tiles ("What the team knows", "Connections") that
are 70 percent empty because their row stretches to the 4-step height. Fix: when nothing has run, lead with one "Get started" tile
(code: the three quick starts or "Describe a first task below"), drop "No spend yet" to the end, and do not stretch short tiles to the tallest
neighbour (`align-items: start` on empty tiles, or merge Knowledge and Connections into one tile while both are empty).

**M3. Pasted images get no confirmation beyond the thumbnail; the thumbnails cannot be told apart or counted.**
Shots: `paste-2-two.png`, `six-images-1024.png`. Steps: focus the box, paste an image twice, then six times. What I saw: a thumbnail
appears with a round remove button; nothing says "2 images", no file name, no text alternative visible; the live region text I sampled right
after the paste was empty (I did not run a screen reader, so announcement is unverified). Remove moves focus to the next
"Remove image 1" button (fine) but the buttons are all named "Remove image N" with N renumbering. Six images grow the dock from 147 to
191 px (tiles shrink from 445 to 401 px of 640) with no cap or "6 images" message. The only discoverability cue is the hint
"paste or drop images" at the top right, which is small and muted. Fix: show a count next to Attach ("2 images attached"), keep a polite status
line "Image added. 2 attached." / "Image removed. 1 attached.", and name the buttons "Remove image 2 of 3".

**M4. Dock note and top-right hint repeat each other and mix in unrelated facts.**
Shots: `eng-empty-1600-dark.png`, `code-empty-1600-dark.png`. The engagement note under the box reads
`5 roles · asks before risky actions · Opens New run. Nothing is sent yet.` (team facts glued to the key reassurance), the code one reads
`Opens New run with your message and images. Nothing is sent yet.`, and the top-right hint `Enter opens New run · Shift+Enter for a new line · paste or drop images`
says "opens New run" again. The hint is 70 characters, one line at 1024 and 1600 (no wrap seen), but it is three facts. The button is
called "Start run" on code and "Start" on engagement while both only open New run. A first-time user reads "Start" and expects a run to begin
(the note is small and below the box). Fix: one line under the box on both Homes: `Opens New run so you can check the settings. Nothing is sent yet.`;
hint: `Enter to continue · Shift+Enter for a new line · paste or drop images`; button: `Continue to New run` (or at least `Next`).

### Low

**L1. "merged lately" and "running now" tiles are mostly empty space.** Shots: `code-full-1600-dark.png` (running now, one title line in a tile ~200 px tall; merged lately
one row in ~170 px), `code-empty-1024-light.png`. Rows stretch to the tallest tile (by design), so short content floats at the top. Fix: cap the
lead tile height when it holds one run, or put the repo facts strip into health.

**L2. At 1024x640 the dock takes 23 percent of the height (147 of 640 px, 30 percent with images) and the tiles region is 445 px.** Shot `paste-2-two.png`. The tile at
the dock's top edge is always cut mid-card (no fade or scroll cue; the scrollbar is thin at the far right). Not crowded enough to block, but only two tile rows are visible. Fix: a short fade
above the dock, and drop the chips row under 700 px height.

**L3. Remove-image buttons overlap the neighbouring thumbnail corner.** Shot `six-images-1024.png`. Circular remove buttons sit on the top-right corner and touch the next thumbnail. Fix: 4 px more gap or inset the button.

**L4. The mode labels differ between pages.** The engagement Home says "Whole team / One assistant"; New run says "Team / Ask one assistant" (`start-new-run-1024.png`, code project). Use one pair of words.

**L5. "Latest files" tile on the engagement Home uses a wrap of four boxes, the fourth alone on a second row** (`eng-full-1600-dark.png`): half-empty row; show four across or three plus "All files".

**L6. Header strip on code Home wraps the folder path onto a second line at 1024** (`code-empty-1024-light.png`), taking 40 px; the full temp path is long and noisy. Show the folder name only, path in a tooltip.

**L7. Heading typography differs between kinds**: code tiles use lowercase mono labels (`spend this month`), engagement tiles use serif title case (`Recent work`). Intentional per the boards, but the shared dock heading changes the same way (`> new run` / `What do you need?`). Mention only.

### Passed (seen)

- Tiles align in columns and rows share a height in all 16 combos (`metrics.txt`); no page scroll, no sideways scroll at 1600x1000 and 1024x640.
- Docked box stays in view while tiles scroll; Start does not send (runs started 0); New run opens with the typed text and the remaining thumbnail; Home shows the same draft again.
- A text-only paste is not cancelled (typed text path untouched); an image paste with focus in the box adds a thumbnail; the remove button works.
- Both themes legible; the waiting tiles have an amber edge and are first when present (engagement); status colours not the only cue (text says "Waiting on you").
- Keyboard: order is header, project settings, tiles' links and Run buttons, Remove image buttons, box, Attach images, Start run, quick starts, then out to "Skip to content" (nothing trapped, Shift+Tab goes back through the thumbnails; Escape leaves focus in the box). Focus ring on buttons is a 2 px outline (`kb-start-focus.png`); the textarea itself has no outline, the dock border lights up instead (`paste-0-focus.png`), visible but subtle.

## Not driven

- The window cannot be made narrower than about 1008 px by `setContentSize` here (an 800x600 request gave 1008 wide), so a narrower dock was not seen.
- A real OS-clipboard screenshot, drag and drop of files, and the Attach images file picker (native dialog); pastes were synthetic `image/png` file items. A real text paste was not repeated (checked by the product's own e2e).
- Engagement "One assistant" carried to New run (only the code project's New run was opened).
- Screen reader speech; macOS; a project with real remote git data (mock repo only); more than 2 runs, files beyond 5, to-dos beyond 2.
- "Waiting on you" Review buttons were seen but not pressed.
- The mock cannot show a schedule that has run (all showed "Not run yet").

## Environment note

Launches failed for a while because the shared `node_modules` was being reinstalled; I waited and re-ran. No link or copy of `node_modules` was created in this worktree.
