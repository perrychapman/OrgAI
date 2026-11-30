# UX review: copy reduction (2026-11-30)

Walked the built app (`npm run build` in this worktree) on the mock adapter with a throwaway data dir, via Playwright's
Electron launch. Text was read from the DOM of each page and screenshots were checked. Screenshots are outside the repo
(`%TEMP%/qa-copy/out`).

Coverage: every page at 1280x800 light. At 1024x700 dark: app Home, Inbox, Chat, Usage, Schedules, New project, project tabs
(Home, Live, History, Files, To-dos, Team, Settings), every App settings pane, project Permissions, Spending limits,
Branches, Team role editor and catalog. Also driven: a live mock run (permission card, plan, org chart proposal, usage,
logs, agents), the run hold card (`[mock:provider-error]`), an engagement project (New project form, Home, Knowledge with 5
items, Files with 5 outputs, Settings), the Schedule editor, To-dos with an item, Chat start, Inbox with a card, first launch
steps 1 to 4. Dark at 1280 was checked on the run view and Inbox. No horizontal page overflow was found at either size.

Not reached or not seen:
- Settings panes Notifications (a section of General), Model prices, Maintenance (engagement), folder trust, updates with an
  available update (dev build says "not available"): read in text only where present; Model prices and Folder trust sit under
  "Advanced settings" disclosures and were not opened.
- Usage page with real runs by eye in dark; org chart proposal in dark; a usage-limit hold card (only the provider-error hold).
- Run hold confirmation dialog: its body text was read ("Starts a new turn with the same connection and model, so it can
  spend. Work so far is kept.") but not screenshotted.
- Light at 1024, dark at 1280 for most pages (text is theme independent; layout checked on the samples above).
- Mock-only artifacts, not copy defects: run titles lose the marker's brackets ("Mockprovider-error ...").

## Verdict: pass with fixes

No breakage that blocks. No spend, permission, irreversibility or secret fact was found missing where the user decides. The
trim reads clean; the remaining problems are leftover redundancy, one truncated hint, and a few labels that lost nothing but
now sit next to a sentence that repeats them.

## Blocker

None.

## Should fix

1. Team hint bar is truncated mid-instruction. Bottom of the Team canvas (1280): "Click a role to edit it. Drag from its
   bottom handle onto another role to change who it reports to. Right-click ..." then "Got it". The ellipsis cuts the one
   sentence that tells you about the context menu. Shorten the hint to one line ("Click a role to edit. Drag its bottom handle
   to change who it reports to.") or let it wrap. Not introduced by the trim as such, but the trim did not fix it.
2. Hold card, first screen: the sticky "Try again" button overlaps the option cards, so at 1280x800 the first option's body
   ("Same connection, same model.") is covered until you scroll, and at 1024x700 only the heading, one sentence and the button
   fit above the composer. The four fact tiles (Connection, Last worked, Last answer, Since) restate the sentence above them
   ("Last answer: The provider could not be reached or answered with an error." repeats the intro sentence; Last worked and
   Since show the same time). Drop the "Last answer" tile when it equals the intro, merge Last worked and Since.
3. Permission card (Edit example.ts, run view and Inbox): "Always allow in this project: the same as Allow for session; nothing
   is saved for later runs." sits under the title and reads as an explanation of a button that is named differently. The button
   below still says "Always allow in this project". Either say what the button does now ("Saves a rule for this project") or
   hide the button in this state. The two lines under the buttons ("Allow once: this call only." and "Allow for session: ...")
   restate the buttons; keep only the session line, which carries the extra fact (until you end the session).
4. Run settings tiles on New run (held, `NewRunPage.tsx`): "How hard the lead thinks." (Effort), "How much the lead plans before
   it works." (Planning), "Between speed, cost and care." (Goal) restate their labels. Delete (rule 1). The page says "The lead
   agent. Other roles keep their own." under Model, which is worth keeping.
5. Chat start (held) says the same safety fact four times: "Nothing becomes a project unless you save it." / "It asks before it
   changes anything." / "Works in a private scratch area. Asks before it changes a file or runs a command. ..." / "Changes
   happen in a private scratch folder. You approve each one." Keep the footer line and "You approve each one"; delete the
   other two.

## Still wordy

Marked (held) where another run owns the file. Strings are as rendered; find the source with Grep.

App Home (held, `components/home/**`)
- "Nothing is running / Give your team a task above." (`dashboard/HomeEmpty.tsx`) plus "Your team: 4 roles. Nothing is running."
  (`lib/teamPulse.ts:467`) plus "Nothing is waiting on you / Questions and permission requests appear here." Three empty
  statements on one screen. Delete the description "Give your team a task above." and the "Nothing is running." tail.
- "Opens New run with this message. Nothing is sent yet." under Review and start, and again "Enter opens New run ..." on project
  Home. One per page is enough.
- "Chat (no project)" and "Just chat with one assistant" chips: second is a duplicate of the first option.
- First launch: "Changeable later in Settings" repeats on every step; the mode rows say "Also called Ask for everything risky."
  / "Also called Auto-accept edits." / "Also called Unattended." (three aliases per row). Delete the aliases from the step, they
  live in Settings. "Mock adapter on: scripted runs, no sign-in, no tokens spent." and the mock footer line say it twice.
- New project form: "Use the mock adapter (no tokens are spent)" and "Runs on the mock adapter (no tokens)." Keep one (mock mode only).

Project Home (held, `ProjectHomeView.tsx`)
- Code project: stat row (branch, last commit, uncommitted, unmerged) is repeated by the Health block ("Unmerged branches none",
  "Changes not committed 1 file"). Drop one of the two.
- Engagement Home: "How to begin" has five blocks each with a title, a sentence and a button, then "What the team knows" repeats
  "See what the team knows" ("Open Knowledge" twice, "Nothing recorded yet. The team adds what it learns as it works, and you
  can add what you know." versus "Knowledge collects what the team learns as it works, and what you tell it."). Delete the
  "See what the team knows" step. Also "An engagement is an ongoing piece of work with its own team, notes, files and knowledge.
  Everything the team does here stays together." can go (the page title and tab names say it).
- "Connections / Manage / Tools and services the team can use in this engagement. / None connected yet." Delete the middle line.

New run (held, `NewRunPage.tsx`)
- "New run / New run. Other runs keep going." (heading plus a repeated fragment).
- "What should the team do? / The orchestrator plans the task and hands parts to its team." and the Orchestrator row "Plans the
  task and hands parts to the team": the same sentence twice.
- "Not enough finished runs of this kind with a known cost to estimate yet." under two "Unknown" values, and a second
  "Likely cost Unknown. Likely time Unknown." (screen reader copy only; fine).
- "These choices apply to this run only. Project settings stay as they are." Shorten to "Applies to this run only."

Composer (held)
- Failed run: "This run failed. Send to try again with its memory." appears as the status line, the aria status and the hold card
  footer; the hint "Enter to send, Shift+Enter for a new line" appears twice (hint row and placeholder). Drop the placeholder
  copy.

Settings
- General (`views/AppSettingsView.tsx`): pane subtitle "Behaviour on this computer." restates the title. Same for Appearance
  "Look and motion.", About and updates "Version, updates and files." (`lib/settingsMenu.ts`), Skills "Reusable know-how for
  roles.", Basics "Name, folder, brief and provider." Delete pane subtitles that only list the contents (rule 3).
- Appearance (`lib/canvasSettings.ts`): presentation descriptions "A connected view of your team" / "A spatial view of your team" /
  "A 3D factory view of your team" restate their labels. Delete. Graph style blurbs are 15 to 20 words each; cut to the look
  only ("Honeycomb tiles around the root." for Hive, "Transit map, one line per lead." for Subway).
- Notifications (held rows): "Shown by your operating system while OrgAI is in the background. Turns every kind below on or off."
  to "Turns every kind below on or off."; per-row second sentences ("The whole run or plan is done.", "A run stopped with an
  error.") restate the row title; "The team stopped and is waiting for your reply. The run is not done." restates too.
- AI providers: page "Where your teams get their models." plus section "One default for new projects and Chat. Projects and roles
  can use another." Keep the section line only. Proxies show a "No proxies yet. Add one to route models through your gateway."
  line, an "Add proxy" button and an "Add a proxy / A gateway your company runs / Route Claude, GPT ..." card: three prompts for
  one action. Delete the empty line and the card's third line. Tier rows: "Most capable / Top tier / Planning, hard problems and final
  checks." and "Standard / Everyday tier" give each tier two names; drop the second ("Top tier", "Deep tier", "Everyday tier",
  "Fast tier").
- Tools and services: every card says "No sign-in needed" or "Sign in" as a status and "Add" / "Sign in" as the button (so
  "Sign in" twice per card). Drop the status line on cards whose button says Sign in. Filters show "Easy sign-in 24" twice (chip
  and section). Section lead "Connect the services your teams use. Sign-in stays on this computer." can drop its first sentence.
- Templates: card text is repeated in detail ("The team new code projects start with: an orchestrator over an implementer, a
  reviewer and a researcher." on the card and on the detail), "Read only" and "Read only. Duplicate it to change it." together,
  and "Saved from your projects / 0 templates / None yet." Delete "0 templates", and the card copy longer than one short line.
- About and updates: "Installed version 0.1.9-dev1" and "About OrgAI / Version 0.1.9-dev1" show the version twice. Help rows:
  "Ask how OrgAI works / Chat answers from the built-in guide. / Ask OrgAI about itself" three lines for one button; "Licences /
  Electron and Chromium." fine.
- Project Permissions (`components/settings/`): "Now: The model's safety check approves routine calls ..." repeats the selected
  card's own description ("Unattended ... Fewest prompts") right above; the table "What happens with Go ahead within the rules"
  is also restated as a sentence (screen reader copy, fine). Delete the "Now:" line.
- Spending limits (`components/settings/LimitsSection.tsx:283`): the day and the month limits carry the same 35 word description
  ("Every run and schedule in this project, at estimated API prices. New runs do not start once it is reached; a live run will
  pause. Blank or 0: no limit. Spent so far: $0.00."). Put the common part once under the section heading and leave "Spent so
  far" per field. The unknown-price fact appears three times ("A run whose model has no known price cannot be checked ...",
  "A run with an unknown price is stopped too.", and the day/month sentence); keep it once, in the Limits lead.
- Branches: "Org chart and setup / The Architect reviews the code, the org chart and the settings, then proposes changes for you to
  approve." beside the "Review the org chart and setup" button restates it; and "Finished copies on this computer: Copies agents
  leave behind. Merged work is safe. Delete a branch under Branches to remove its copy." when the pane is Branches itself.

Run view
- Role editor: "What it can use" shows the chips (Read files, Change files, Run commands) and a second row "Tools / Edit / Can read
  files, change files and run commands." with warning icons: the same list twice. Delete the sentence row, or the chips.
  "Instructions / Responsibilities, delegates and the brief are added at run time." then a "Responsibilities" label and "Preview
  final prompt / Not available yet." (`components/RoleInspector.tsx:273`): delete the note and the "Not available yet." line.
- Team assistant tray: four helper lines stacked under the controls ("Nothing changes until you approve." / "Searches the
  internet. Unverified." / "Recommend uses the AI and counts toward your usage. Re-check is free." / "Find tools and skills for
  your team. Looks at this repo, your computer and your library first."). Keep the second and third (they carry the spend and
  leaves-the-machine facts); delete the fourth and fold the first into the placeholder.
- Team catalog: "Plugins · 0 / Claude Code plugin folders that bundle skills, tools and commands. / Add plugin folder / No plugins /
  Add a plugin folder." says "add a plugin folder" twice, and Skills/Tools sections give a section line, an empty title and an
  empty line. Delete the "No plugins / Add a plugin folder." empty state or the section line.
- Run header: "Set when the run started; it cannot change during a run." is repeated for Effort and Goal tooltips; once is enough.
- Permission card: see Should fix 3.
- Org chart proposal card: "Approving replaces the project's org chart with these roles. You can edit them later." followed by
  "This run can use the new roles now. Removed roles stop at once. Roles it cannot take wait for the next run." Keep the first;
  shorten the second to "Applies to this run now where it can."
- Usage side tab and Usage page: "All projects and chats, 1 Nov to 30 Nov 2026 · 2 runs" shown three times; "No runs in the previous 30
  days to compare." plus "No projection for a rolling period" plus four "no prior data"; "Cost, Tokens and Runs choose what the
  chart shows." restates the control; "Not enough runs yet / Cost per run needs at least three priced runs." (keep one); the
  keyboard help line "Left and Right move between days, Home and End jump to the first and last, Enter narrows the page to the
  day, Escape hides the details." is 30 words visible under the chart (move to a tooltip on the chart, or shorten to "Arrow keys
  move between days."). Button "Go to Dashboard" says Dashboard where the nav says Home.

Other pages
- Schedules: header "Runs only while OrgAI is open. Each run uses tokens. Times use this computer's time zone." and the editor
  footer "Runs only while OrgAI is open. Each run uses tokens." repeat. Keep the footer in the editor (where saving decides) and
  the time zone fact; delete from the page header the second sentence. Empty state "Ask in Chat, for example: 'Review new pull
  requests every night at midnight', or create one here." is long; "Ask in Chat or create one here." Also the empty state offers
  "New schedule" twice (header and body).
- Knowledge list: kind chips show counts that the group headers repeat ("People 1" twice); every row carries an "Agent" tag even
  when "Recorded by Team" is the only origin. Fine for use, cosmetic.
- History: "Run it again" panel is three lines (button, hint, the paragraph "Run it again opens the New run page for QA Copy with
  ... filled in; nothing is sent until you start it there.") before the "not carried over" line. Keep "Opens New run with the same
  request" and the not-carried line; delete the paragraph.
- Files: "No files yet. / Files agents produce appear here." and "Select a file to preview it." fine; the count appears in the
  header and the footer ("0 files" twice).
- To-dos: "For this project" label above the field; "1 open 0 done" and "Added “Ship it”." status fine.
- Chat start (held): see Should fix 5; "New chat / New chat. Other sessions keep going." has the same fragment twice.

## Fine

- First launch steps read as steps; no empty containers. Skip setup and Continue states OK.
- Dashboard, Inbox (empty and with a card), Chat, Usage (empty), Schedules (empty, editor), Knowledge (empty and with items), Files
  (empty and with outputs), To-dos, History, all project settings panes and every App settings pane rendered with no empty
  container, stray separator, orphaned label or reference to removed text ("below", "above"). Hint-less rows keep their spacing
  (no jump seen where a hint used to be): Keep-awake, Accent tint, Revise dialog, role description.
- The Role editor "What this role does" textarea is clear from its placeholder alone; "Saved on Orchestrator." reads right.
- Safety facts verified visible at the decision point: permission card (scope, "until you end the session"), org chart proposal
  (replaces the chart, edit later), run hold confirmation ("it can spend. Work so far is kept."), Recommend ("counts toward your
  usage"), Evaluate skills ("up to 20k tokens"), Searches the internet. Unverified., Schedules ("Each run uses tokens"), New
  run spend limit ("Pauses and asks at the limit. Can only be lower than the project's limit."), Branches danger zone ("Your own
  files stay."), Practice kit ("Secret values and sign-ins never go in it."), Report a problem ("Nothing is sent until you
  submit."), provider auth hints. No place found where a spend, permission, irreversibility or secret-storage fact vanished.
- No horizontal overflow at 1280x800 or 1024x700, light or dark; 1024 collapses the sidebar to the rail as designed.
