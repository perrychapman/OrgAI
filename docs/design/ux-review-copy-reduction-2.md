# UX review: copy reduction, second walk (2026-12-01)

Built this worktree (`npm ci`, `npm run build`) and drove the app on the mock adapter, throwaway data dirs, Playwright's
Electron launch (scripts in `%TEMP%\qa2`, screenshots in `%TEMP%\qa2\shots`, outside the repo). Text read from the DOM and
screenshots checked. Sizes 1280x800 and 1024x700, light and dark, for Home (code and engagement), New run, hold card,
Team, Spending limits, Usage, App settings General, Appearance, AI providers, Tools and services. Chat start at 1280 light
(edits off), 1280 dark and 1024 light (edits on), and with a folder. Keyboard pass: Tab order on Home, New run tiles, hold
card; the Chat edits switch and the Notifications switches checked by state.

Not reached: Schedules header by eye (read as text only), History detail by eye (text only), Team catalog Plugins block by
eye (text only), a usage-limit hold card, Chat with edits switch toggled by keyboard (state read, not driven by keys), the
Home "ahead of remote" and "behind remote" states (needs a remote). No other states were skipped.

## Verdict: pass with fixes

No blocker. No spend, permission or irreversibility fact is missing where the user decides. One state looks wrong
(Notifications master off), the hold card still hides its primary action, and a handful of facts are still said twice.

Counts: Blocker 0, Should fix 5, Still wordy 12, Fine 11.

## Blocker

None.

## Should fix

1. Hold card: "Try again" is off screen without scrolling at both sizes (measured below). The tray scrolls, but the only cue
   is a thin scrollbar and, at 1280, a 5 px sliver of the button; at 1024 nothing of the button shows and the option cards
   are cut at their top edge. Recommendation under "Hold card".
2. Notifications, master off: each of the seven kind rows loses its description and shows the same line, "Turn on
   notifications first. Your choices are kept." seven times, and every switch reads off (`aria-checked=false`, disabled)
   although "your choices are kept". The user cannot see what is kept, and the row no longer says what it covers.
   Fix: keep each row's own description and show the kept choice dimmed, and put "Turn on notifications first." once
   under the master row. If the choice cannot be shown, say it once only.
3. Notifications, master off: "Play a sound / A chime when a decision is waiting on you." stays enabled while every
   other row is disabled. If a sound only follows a notification, disable it with the rest; if it is independent, fine
   and unchanged (not verified which).
4. Code Home Health card repeats the branch: strip "branch main" and the Health card's top right "main" (Dirty fixture,
   both sizes). Delete the Health card's right label, or the strip's branch when Health shows. The git facts themselves are
   now once each (see Fine).
5. Team role editor has two controls named Edit one above the other: "What it can use  Edit" (header link) and the Tools row
   button "Edit" (1280 light, role Implementer). Their targets are not clear from the label. Rename the header link
   ("Choose") or delete it and keep the row button.

## Still wordy

Strings as rendered. Find the source with Grep.

- Spending limits lead (4 sentences, 47 words) then the per-run row repeats two of them: lead "Blank or 0: no limit. A run
  whose model has no known price cannot be checked, so it does not start while a limit is set, and a live one is stopped."
  against row "Blank or 0: no cap. Unknown price also stops it." Proposal: lead "Limits use estimated API prices. New
  runs do not start once a day or month limit is reached. A run with no known price cannot be checked, so it does not start
  while a limit is set." and the row "Stops a run at this estimated cost. Blank or 0: no cap." Keep "(on a plan, a safety
  cap, not money billed)" only if the plan fact must stay, as a separate short line. `components/settings/LimitsSection.tsx`.
- "Limit how many agents one run starts / Counts every agent a run starts." restates its label. Keep only
  "Continuing an ended run starts a new count."
- "Max concurrent subagents / Reports that may run at once." and "Max subagent depth / 1: reports cannot create subagents."
  fine; the "Warn me at / A notice when spending reaches this share of a limit. Applies to every project." could be
  "Applies to every project."
- Usage hero: "No runs in the previous 30 days to compare." and the KPI chip "no prior data" say the same thing on the same
  screen, and the hero label "Estimated cost 2 Nov to 1 Dec 2026 (30 days)" repeats the scope line directly above it.
  The KPI "Estimated cost $0.010" repeats the hero value. Delete the hero's compare line when the tile says "no prior data",
  or the tile's chip. The other three KPI tiles look intact without the chip (no empty container, no gap).
- Usage: "Cost, Tokens and Runs choose what the chart shows." (restates the control), "Where it went / Ranked by estimated
  cost." next to "All of this period's estimated cost is in Perm.", four efficiency rows each "Too few runs" plus a full
  sentence ("Cost per run needs at least three priced runs.", "Overlap needs at least three team runs ...", "This needs at
  least three team runs ...", "This needs at least three runs."). Proposal: one line under the Efficiency heading, "Needs at
  least three runs", and rows show only "Too few runs".
- Usage chart keyboard help (30 words) is in the page text; it is screen reader only (not visible in the screenshots), fine.
- AI providers: "Model tiers" heading then "Model tiers on Anthropic" directly under it; four tier rows each end "Roles None".
  Delete the second heading line, and show "Roles" only when a role uses the tier. Section lead "One default for new projects and
  Chat. Projects and roles can use another." is fine.
- Tools and services: tiles under "Needs your own app" each carry the badge "Needs your own app", and under "Needs a token"
  each carries "Paste a token". The section title already says it. Delete the tile badge when the section title is the
  same words. "Easy sign-in 24" is both a filter chip and the first section title on the unfiltered list.
- Home Spend tile: "No spend yet" with "no run this month" under it. Delete the second line.
- Engagement Home: dock note "5 roles · asks before risky actions · Opens New run. Nothing is sent yet." repeats the
  Team tile "5 roles in 1 group · asks before risky actions" on the same screen. Keep "Opens New run. Nothing is sent yet."
  in the dock note.
- Code Home Team tile: "4 roles" heading and "4 roles · goes ahead within the rules, asks when unsure" under it. Drop the
  repeated count: "Goes ahead within the rules, asks when unsure."
- New run: screen reader copy "Likely cost Unknown. Likely time Unknown." after the visible tiles (not a visual issue).
  Visible: "Not enough finished runs of this kind with a known cost to estimate yet." could be "Not enough finished runs to
  estimate."
- Permission mode card in the New run row says "Asking you / Go ahead within the rules / From this project's settings." fine.
- History detail "Run it again": "Opens New run with the same request" then "Uses the project's current settings. Model,
  effort, permission mode, goal and images are not carried over." The first half of the second line is implied by the
  last. Proposal: "Model, effort, permission mode, goal and images are not carried over."
- Notifications rows (master on): "When the team replies and waits for me / Waiting for your reply. The run is not done.",
  "When a run finishes / The whole run or plan is done.", "When a run fails / It stopped with an error." restate their
  titles. Keep only "The run is not done." on the reply row; delete the other two descriptions.

## Fine

- Code Home git facts, seen in four states (clean repo with one commit and the app's `.orgai/` excluded, clean repo
  with `.orgai/` untracked, an uncommitted file, not a git repo; both sizes, both themes, no layout difference):
  - Clean: strip "branch main, last commit just now, uncommitted none, unmerged none, folder"; no Health card; each fact once.
  - Uncommitted: "uncommitted" leaves the strip, Health shows "Changes not committed 2 files" (red dot); nothing
    lost, nothing doubled.
  - Not a git repo: strip shows only the folder, a plain line "No git information for this folder." and neither
    "uncommitted none" nor "unmerged none". Unknown never reads as clean. The line could say "Not a git repository", but it
    is not misleading.
  - Observed, not a copy defect: a freshly created project reads "Changes not committed 1 file" because the app's own
    `.orgai/` folder is untracked in the repo (first-run state of every code project unless the repo ignores it).
- Engagement Home (1280 and 1024, light and dark): three steps with one line each, each with one button; empty description
  "No description yet. Add a description", Knowledge "Nothing recorded yet. Add something you know", Connections "None
  connected yet." No orphaned separator or empty container; at 1024 the lower tiles sit behind the dock and scroll
  (existing behaviour).
- New run page: Effort ("Model default"), Planning ("Quick plan"), Goal ("Balanced") are understandable from the label and
  current value; the Asking you tile shows the permission mode and where it comes from; Model keeps "The lead agent. Other
  roles keep their own."; Spending limit keeps "Pauses and asks at the limit. Only lower than the project's."; "Applies to
  this run only." sits below the grid without a gap problem. The Goal tile has dead space below its value (the row shares
  its height with Spending limit); cosmetic. Tab order follows the grid: Model, Effort, Permission, Planning, Goal, Limit.
  At 1024 the composer hint row ("Enter to send, Shift+Enter ...") is not shown, and the placeholder no longer carries it.
  Enter sending is conventional; if the hint is meant to be visible at 1024, the row is hidden by a width rule.
- Chat start: the safety fact is stated once, in the edits switch hint, "Changes happen in a private scratch folder. You
  approve each one." (with a chosen folder: "Changes happen in clean. You approve each one."). It reads right with the switch
  on. With the switch off the same sentence stays and the user is not told that off means no changes; the footer says
  "Runs on Everyday tier (sonnet) via Anthropic. Mock run, no tokens." (folder chat adds "Works in clean."). A first-time
  user learns where changes happen and that it asks first before sending, from the switch row. The one gap: nothing says
  what the switch off does. Optional: "Off: answers only." as the off-state text.
- Chat start footer, switch and "Work in a folder instead" align at 1280 and 1024, light and dark; the folder field
  has Browse and Clear.
- Settings General Notifications, master on: every row has its description; master text "Shown while OrgAI is in the
  background. Turns every kind below on or off." reads fine. Switches carry labels.
- Appearance: presentation choices (Graph, Pocket Office, Factory Floor) without descriptions read fine; graph style
  blurbs are one short line each ("Honeycomb tiles around the root."); no empty block.
- Team: hint bar fits on one line at both sizes ("Click a role to edit. Drag its bottom handle to change who it reports
  to." plus "Got it"); role editor has no tool chips, the "What it can use" block keeps the Tools sentence with warning icons
  for change files and run commands; assistant tray shows the placeholder, "You approve every change." and the internet and
  spend lines, no stray blank row; "Saved on Orchestrator." reads right.
- Spending limits at 1024: no overflow; "Spent so far" under day and month only; unknown-price fact visible in the lead.
- AI providers: proxies show "Proxies (0)", "Add proxy" and one "Add a proxy" tile with no empty line; tier rows have one name.
- Tools and services: tiles whose button says Sign in carry no status badge; "No sign-in needed" tiles keep it; no duplicate
  "Sign in".
- Permission card on a mock run: one line under the buttons, "Allow for session: auto-accepts file edits until you end
  this session.", with the "Always allow in this project: saves nothing for later runs, so it works like Allow for session."
  line above the diff. All four buttons present. The wording ties to the buttons.
- Schedules header: "Runs only while OrgAI is open. Times use this computer's time zone." empty state "Ask in Chat or create
  one with New schedule." with an Open Chat button; one New schedule button. "Each run uses tokens" is no longer on the
  page, it is on the editor footer (not walked; was present in the first walk).
- No horizontal overflow on any walked page at 1280x800 or 1024x700, light or dark.

## Hold card (`[mock:provider-error]`), measured

Tray scroller `.frame-tray`, bottoms in viewport pixels:

| size | tray (top to bottom) | card bottom | "Try again" button | option cards bottom | tray overflow |
| --- | --- | --- | --- | --- | --- |
| 1280x800 | 512 to 800 (288 high) | 838 | 795 to 821 | 775 | 50 px |
| 1024x700 | 457 to 700 (243 high) | 783 | 740 to 766 | 720 | 95 px |

Light and dark are identical. The action row is a plain last row now (no covering), so nothing is hidden by it any more,
but the button sits below the fold at both sizes: 5 px of it shows at 1280, none at 1024.

Keyboard: the card's tab stops are the two radios and "Try again" (3 stops). Focus on the first option then one Tab reaches
the button and the tray scrolls to it (button at 645 to 671 inside tray 457 to 700 at 1024). There is no initial focus in
the card, so from the transcript or composer the user needs the Tabs to reach the card first (not measured further).

Recommendation: change, do not keep as is, and do not return to a sticky bar. A sticky bar at this height repeats the
earlier finding (bar over the options at scroll 0: only heading, one sentence and the bar fit at 1024). Instead make the
card shorter so the button is inside the tray at rest:
1. Merge the two fact tiles (Connection, Last worked) into one inline line, "Anthropic, last worked Dec 1, 08:42 PM".
   They take about 52 px (tile heights plus gap in the screenshot), which equals the 50 px overflow at 1280, so the
   button comes fully into view at 1280.
2. At 1024 the card still overflows by about 45 px after that. Put the primary button in the same row as the pill row
   ("Waiting", "Nothing is lost while it waits") or drop the sentence "The provider could not be reached or answered with an
   error. Retry, or choose another model." to the one line "Retry, or choose another model." (about 20 px), and keep
   a visible scroll cue (the tray already scrolls). If 1024 must fit fully, move the action row above the options (the
   labels "Try again" / "Use another model" are the same as the radios, so the button can sit in the head row
   and act on the selected option).
Without those, the minimum is to make the tray's scrollbar visible at rest and give the card a bottom fade, since at 1024
only a faint scrollbar says there is more.

## Spend, permission, irreversibility, unknown value

No fact found missing at its decision point: hold card ("Nothing is lost while it waits", confirmation text unchanged);
permission card scopes; Limits unknown-price rule; Recommend and Search internet notes; Chat edits switch ("You approve
each one"); New run limit; "Mock run, no tokens" footer. One loss in kind: Notifications master off hides what each kind
row does (Should fix 2).

## Files

Only this file was created: `docs/design/ux-review-copy-reduction-2.md`. Scripts and screenshots are outside the repo
(`%TEMP%\qa2`).
