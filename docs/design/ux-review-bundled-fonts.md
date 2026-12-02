# UX review: bundled Inter and JetBrains Mono (layout regression walk)

Reviewer: UX Researcher. Build: worktree head `27478a16` (includes `d7bcf94b`), `npm run build`, then the built app driven
with Playwright on the mock adapter (`ORGAI_MOCK=1`, throwaway data dir per run, no tokens). Scope: layout regressions
from the font change only; whether Inter is a good choice is not judged.

Screenshots and scripts: `e2e/shots/ux/bundled-fonts/` (gitignored, not committed). Pairs are named `<scene>-<size>-<theme>-<text>-NEW.png`
and `-OLD.png` (OLD = `--font-sans` / `--font-mono` temporarily set to Segoe UI Variable / Cascadia Code on `<html>`, then removed).

## Method

- Window: content size 1024x640 ("small") and 1600x1000 ("large"). Themes: dark and light. Text size: default, small, large
  (`data-text-size`; all 12 combinations on the main screens, a subset on the rest).
- For every screen a script collected, for every element that owns text, its line count, clip state (scroll vs client size
  with overflow set), ellipsis and computed face, once with the new fonts and once with the old ones, then diffed. A
  finding is something that wraps to more lines, or starts to clip or ellipsize, only with the new fonts. Elements that
  clip in both states are pre-existing and not listed. Hidden screen-reader-only text is ignored. The diff is by element
  text, so it only sees states the script reached; the Team header problem below was found by eye on a screenshot after
  the diff missed it (see "Not checked").
- Screens reached: Home, Inbox, Usage, Schedules, Chat, command palette, project Home, New run, a live work run (mock default
  script: plan, an agent hand-off, a permission card, then a follow-up with italic, bold, inline code, a link, a list and a
  fenced code block), run dock tabs (Transcript, Agents, Plan, Usage, Files, Logs), History, Files, To-dos, Team (canvas,
  Catalog, Role panels), project Settings (all four panes), App settings (General, Appearance, AI providers, Tools and services,
  Skills, Templates, About), an engagement Home, Knowledge list and Graph, sidebar context menu.

## Verdict

NO BLOCKERS. Two should-fix regressions, about a dozen minor ones. The face change is confirmed in use, there is no launch
flash, numeric columns still align, and markdown, code blocks and canvas labels render correctly. Nothing is overlapped or
unreachable. The damage is limited to a few places that were already tight at 1024 px or beside an open side panel.

Count of regressions: blocks 0, should fix 2, minor 12 (a further ~50 plain paragraph re-wraps that only add a line to
auto-height text are not counted; see "Benign re-wraps").

## Fonts are really in use

- `getComputedStyle(document.body).fontFamily` = `Inter, "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif`.
- `document.fonts.check('13px Inter')` = true; `check('13px "JetBrains Mono"')` = true.
- `document.fonts` after load: Space Grotesk normal loaded, Inter normal loaded, JetBrains Mono normal loaded, Inter italic
  unloaded (it loads the first time italic text is drawn; the markdown walk's italic rendered in Inter italic).
- Launch swap: an animation-frame probe from navigation start shows `Inter` unavailable at 19 ms (before the sidebar exists) and
  available at 72 ms, when the sidebar first exists. First paint 44 ms, first contentful paint 104 ms on reload. The font files
  are inlined (no font resource entries), so there is no visible fallback-to-Inter swap or layout jump. Only the Inter italic
  face is fetched late; the first italic line could not be seen to jump.
- Faces seen on screen: Inter for UI text, JetBrains Mono for code, ids, chips and the node subtitle, Space Grotesk for
  headings. Engagement headings report `Fraunces` first; it is not bundled and not loaded (not in `document.fonts`), so the
  serif fallback is used. Pre-existing, unrelated to this change.

## Findings: should fix (regression)

### S1. Run dock tab strip clips the last tab: "Logs" becomes "Lo"

- Screen: live run, right-hand conversation dock tab row (`[data-testid=run-dock]`, tabs Transcript, Agents, Plan, Usage, Files, Logs).
- Size / theme / text: 1024x640, dark and light, default text. (With 5 tabs, as in the permission-pending run, "Logs" fits.)
- What happens: when the run has an Agents tab (any run with reports), the sixth tab is cut off at the dock edge and reads
  "Lo". Old font: "Logs" fully visible. Same row also loses its count gap ("Agents 3").
- Repro: ORGAI_MOCK=1, create a code project, start a run, Allow once, wait for the reports to finish, 1024x640.
- Shots: `live-run-transcript-small-dark-default-NEW.png` vs `-OLD.png`.
- Fix hint: let the tab row scroll with a visible affordance, or shorten "Transcript" or drop the tab padding at dock width < 300.
- Fixed 2026-12-01: in the dock container rule (max-width 340, transcript.css) the compact tabs also take `padding-inline: var(--space-0h)`. Measured at 1024x640 default, dark and light: strip scrollWidth 289 -> 271 = clientWidth 271, Logs right edge 1014 of 1020. Large text still overflows (303 vs 271): the strip scrolls horizontally (already overflow-x auto, tabs stay keyboard reachable), Logs is partly cut at scroll position 0. Checked with a throwaway Playwright script on the mock; e2e/run-hold.mjs passes.

### S2. Team header count truncated to "4 ..." when the side panel is open

- Screen: Team tab, header (`.team-header-count`, "4 roles"), with the Catalog or Role panel open.
- Size / theme / text: 1600x1000 dark default and light large (the header is 1368 px wide with the panel open). Not seen at 1024x640.
- What happens: the count shrinks to 25 px and shows "4 ..." because it needs 39 px with Inter (35 px with Segoe, which
  fit exactly). The word "roles" is lost, so the count reads as unfinished.
- Repro: Team tab, open the Catalog tab of the side panel at 1600x1000.
- Shots: `team-canvas-large-NEW.png` vs `-OLD.png`; measurements from `walk6.mjs`.
- Fix hint: `flex-shrink: 0` and `white-space: nowrap` on `.team-header-count` (the title and count are pinned, the toolbar buttons to the right should yield first).
- Fixed 2026-12-01: `.team-header-count` no longer shrinks or ellipsizes (`flex: 0 0 auto`); the container rule that hides it also applies from 800 to 1000 px of header, where the labelled buttons collide with it (at 984 px it overlapped them by 2 px). Measured at 1600x1000 with a panel open (header 984 px): count hidden, 327 px free before the buttons (was 25 px wide, "4 ..."); at 1024x640 (header 584) "4 roles" shows 39/39 px with 159 px free. The closed-panel 1600 header (about 1368 px) was not measured; by the rule it shows the count in full. The 1000 px bound was not re-measured at large text. e2e/team.mjs passes.

## Findings: minor (regression)

All are cosmetic; the text is still reachable, nothing overlaps.

1. Composer "Effort" chip clips its value: "Model defau" (old "Model default"). Live run composer, 1024x640, dark and light, default text. `live-run-transcript-small-dark-default-NEW.png`.
   Fixed 2026-12-01: in the open dock the static Effort and Goal chips get a floor (`min-width: calc(var(--space-16) * 2)`, run.css) so the value ends in an ellipsis, and Effort has a title with the full value. Measured at 1024x640, dark and light, default and large: chip 128 px, value 78 px in 71 px (default), 91 in 66 (large), title "Effort: Model default". The row still scrolls for the chips to its right (by design). e2e/run-hold.mjs passes.
2. Run header folds one chip earlier: the permission-mode chip "Go ahead within the rules" collapses to its shield icon and the "..." overflow count goes from 4 to 5. 1024x640, default text (all themes). The fold is by design, the new font just reaches it sooner. Same screenshot pair.
3. Dock stats line wraps: "claude-opus-4-5  4.0k in / 151 out  $0.00789  34s  idle" now breaks cost onto a second line (two lines vs. old one-and-a-bit). 1024x640. Same pair.
4. Org-chart node subtitle (mono) ellipsizes earlier: "orchestrator · opus-4..." and "implementer-1" clipped in the 76 px span (`rf__node-mock-report-1`). Live run canvas, both sizes and themes, default text. `live-run-small-dark-default.png`.
5. Dock Usage tab: agent names `implementer-1` / `implementer-2` (`.usage-link`, 82 px) ellipsize. 1024x640 default text; Orchestrator at large text.
6. Connector tile descriptions (`.connector-desc`, one-line ellipsis) cut off words that fitted before: "Read your Google Docs documents.", "Search the web and read pages for resear...", Figma, Sentry, Drive, Notion, Supabase, Asana, Calendar. Settings > Tools and services, 1600x1000 default and 1024x640 default, both themes. `set_app-mcp-library-large-dark-default.png`. (Descriptions were already truncated for longer ones; more are now.)
7. Appearance > canvas theme tiles (`[data-testid=canvas-preset]`): the 2-line description clamp now cuts text ("Dots, curved lines, cards, to..." vs "...top..."), and the label "Mission control" wraps to two lines at small text; "Honeycomb tiles around the root.", "Name tags in rings, over stars." gain a clipped third line. 1024x640 default and small text. `canvas-preset-small-NEW.png` vs `-OLD.png`.
8. Settings > Templates: built-in template description clamp (`.mcp-clamp`) goes from 2 to a clipped third line at 1024x640 small text (and large window, small and large text). `set_app-kit-small-dark-small.png`.
9. Usage > "Lead alone" and "With reports" table headers (`usage-lead-row`) wrap to two lines in a 77 px column. 1024x640, small text, both themes. Numbers beneath stay aligned.
10. Project Settings > Permissions: the mode card title "Edit freely, ask for commands" wraps to two lines (`.perm-card-title`, 185 px) at 1024x640 default text; card text gains a line at large text. `perm-cards-small-NEW.png`. Cards are auto height, so only the rhythm changes.
11. Knowledge list: kind filter chip "Open questions" clips by a pixel or two at 1024x640 large text; Home dashboard running-row caption "Allow: Edit example.ts · Waiting on you" (`.dash-run-cap-text`) ellipsizes at 1024x640 large text.
12. About: the data-folder path in mono (`about-block`, `.mono`) ellipsizes at 1600x1000 large text where the old font fit.

Unclear cause: the project header title `h1` ("Fonts walk", Space Grotesk, unchanged face) is flagged as clipped at 1024x640 large text on every project tab. The face did not change, so the cause is a neighbour (the tab row now needs more room); the title text remained visible in the screenshots I opened. Treat as a possible knock-on, not confirmed.

## Benign re-wraps (not counted)

About 50 unique paragraphs and hints (settings descriptions, empty-state text, hints, the permission card "Always allow in
this project: ..." line, History again-note, Usage readings, chat example buttons, engagement Home) now take one more line
in auto-height containers, often only at 1024x640 or large text. Examples: `skill-eval-cost-hint`, `history-again-note`,
`perm-scope-project`, `usage-eff-reading`, `nr-tile__help`, `run-dock` message bubbles, `team-catalog` hint, chat example
buttons. Nothing is clipped; page scroll was not introduced in any screen I reached. In the dock, fenced code and `pre`
blocks wrap one extra line at large text (JetBrains Mono is wider than Cascadia); they scroll horizontally as before.

## Checked and fine

- Numeric alignment: Usage tables use `font-variant-numeric: tabular-nums` in Inter (18 table cells, right-aligned). Stat numbers use Space Grotesk with tabular-nums. A handful of count chips (4 elements) are not tabular, left aligned, standing alone: no column to misalign.
- Markdown in the transcript: bold, italic (Inter italic), bold-italic, inline code in JetBrains Mono, links, lists and a fenced block render without clipping; inline code chips are not overflowed. `live-run-transcript-small-dark-default-NEW.png`.
- Knowledge graph canvas labels: no clipping against the pill or node at 1024x640 dark and 1600x1000 light; long names ellipsize by design at the same length as before. A few labels overlap neighbouring nodes ("Data protection addendum" / "Identity provider") because of node placement, not font width (not compared against the old font on this canvas; the engine caches label widths and the face was already loaded before the graph opened). `eng-knowledge-graph-large-light-default-NEW.png`.
- Command palette, sidebar context menu, Inbox, History, Schedules, Files, To-dos, New run settings tiles, provider tiles, Settings navigation, Home: no new clipping at any combination run.
- Faces: no element outside Inter, JetBrains Mono, Space Grotesk and the engagement serif was found.

## Not checked

- macOS: cannot be run here.
- Native application menu and native dialogs (not drivable by the renderer driver).
- App-level confirmation dialogs (End session, delete) and the model picker popover: the script's clicks did not open them in the run state it had (a pending permission card), so they were not seen. The permission card "Details" expansion was not seen either.
- Outputs tab, Schedules with real entries, Inbox with several decision cards, History with many runs, long/real-world names: the mock gave one run and empty lists.
- The detector missed the Team header count (S2) because the Team scene was walked with the side panel closed; other screens with an open side panel or popover may hide similar misses. The Team Catalog and Role panels were walked afterwards at four combinations with no further finding.
- Canvas text in the Factory Floor and Pocket Office scenes (not enabled in this walk).
- Keyboard pass: not done; this walk is about layout. No focus order or ring change is expected from a font change and none was looked at.
- Windows only, Chromium via Electron; pixel measurements are Windows font rendering.
