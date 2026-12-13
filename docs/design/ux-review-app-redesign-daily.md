# UX review: app redesign, everyday pages (post-landing walk)

Reviewer: UX Researcher. Build: `f13e355c` (dev, `npm run build` clean). Date: 2026-12-13.

How it ran: the built app, `ORGAI_MOCK=1`, a throwaway data dir (`/tmp/ux-daily-data`), driven by a throwaway script on
`e2e/lib.mjs` (not committed). Sizes 1600x1000 and 1024x640 (set with `setContentSize`), dark and light (`appearance.theme`), mouse
first and then a keyboard-only pass per page (Home, a code project home, Chat, Tools helper; Inbox keys by hand: Enter, Esc, J).
Token-free only. Two code projects and one engagement were made through the sidebar +, the project dialog and the first-launch form.
Specs compared: `app-design-system/pages/Shell, Main, Project, Engagement, NewRun, NewProject, Inbox, Chat, Helpers`, the
`impl/F6, F7, P1, P3, P4, P11` notes ("Where it differs" and "Open" were treated as known and are not re-reported unless the harm
is larger than the note says). Screenshots: `e2e/shots/ux/daily/` (gitignored; names are given per finding).

Not at 1440 or 760 wide, and not with reduced motion: the brief asked for the two sizes. See "Not driven".

## Verdict

PARTLY MET. The redesigned pages work as a first-time user would hope on the main paths: Start run on a project home told me before
I pressed it that it would start a run and open Live, and it did; New run showed what the run would start with and warned before
widening to Bypass; Allow once in the Inbox answered once and a second press was refused in plain words; Back, Forward, Alt+Left and
the keyboard reorder all worked with clear announcements; typing was never interrupted by an arriving decision. No High finding: nothing
a user could do before is lost, and nothing that spends or weakens a gate happened without the press that says so.

The weak spots are small words and small places a first-time user trips on: the very first "+" on a fresh install does nothing visible;
the helpers' "Set by the helper" permission chip explains itself only in a hover tooltip; the Inbox goes by four names; the Health tile says
"Passing" about runs that never ran a test; a limit set on New run is not visible once the run is live; and the 56 px rail at 1024x640
loses a project behind a nested scrollbar as soon as a decision is waiting.

Report to the lead: no High, so no issue is required before the next run; the Medium findings (M1 to M7) should be filed.

## Findings

### High

None found.

### Medium

**M1. First launch: the + beside "Code projects" and "Engagements" does nothing you can see.**
Page: Home, first launch (no projects). 1600x1000 dark. Shot: `newproject-code-plus-1600-dark.png`.
Did: on a fresh profile, clicked "+" beside "Code projects" (aria-label "New code project"). Happened: no dialog, no scroll, no kind
chosen; focus stayed on the sidebar and the Home form below still said "Choose what this project is for." Expected: the Code project
tile chosen (for the Engagements "+", the Engagement tile) and focus in the form, as the dialog does once a project exists (there
both "+" buttons did open the dialog with the right kind checked and focus on it: good). The sidebar also offers the same thing a
second time as the "New code project" link under the empty group, with the same result. A first-time user's first task is exactly this.
Fix: on the first-launch form, "+" and the group links choose the tile and move focus to Name or the first field, and announce
"Code project chosen." Reference: F6 notes say both "+" open the same form; that is true but not the whole story here.

**M2. Tools helper and Skills helper: the "Permissions: Set by the helper" chip cannot be understood or reached.**
Page: Tools helper and Skills helper, start screen and conversation. 1600 dark, 1024 light. Shots: `tools-helper-1600-dark.png`,
`tools-helper-conversation-1600-dark.png`, `tools-1024-light.png`.
Did: read the chip, tabbed through the page (stops: Back, New session, three example chips, field, Attach, Model, Effort, the
"Let it build a server" switch, "Change the default model"). The chip is not a stop. Happened: "Set by the helper" is a `<span>`
with a `title` only ("The MCP and Skill assistants keep their own permission mode."); no tabindex, no aria-label. A mouse user has to
hover to learn anything and still does not learn what the helper may do. The line under the box ("It asks before every command and
edit.") belongs to the switch, not the chip. `Helpers.md` section 8 asks for an accessible name that says why the chip cannot change.
Expected: the chip says what it means in words on screen. Recommended copy: chip "Permissions: Asks first" with the visible helper
text "The helper asks before every edit or command. You cannot change this here." and an accessible name of the same sentence. If the
mode really differs (reading only until the switch is on), say that: "Reads only. Turn on 'Let it build a server' to let it write."

**M3. The Inbox has four names. (Owner decision pending; listing every place as asked.)**
Pages: sidebar, page, Home, project top bar, palette. Both sizes and themes. Shots: `home-with-decision-1600-dark.png`,
`inbox-permission-1600-dark.png`, `code-home-decision-open-typed-1600-dark.png`.
Observed words: the sidebar row, its rail tooltip and name, the page title, the h1, the top bar and `document.title` ("Inbox · OrgAI"),
the command palette entry and the palette search ("need" finds "Inbox"; "needs you" is not a word it knows): **Inbox**. The bell
next to the row, its popover and the project top-bar chip: **Needs you · 1**. A project's sidebar row, a run row in the sidebar and
the Live status chip: **Needs you**. Home: card "Needs you", sentence "Hello. 1 decision needs you." / "Nothing needs you."; the
row's accessible name: "Inbox 1, 1 waiting on you"; the bell's name: "Everything waiting for you"; the empty Inbox page: "Nothing is
waiting on you." So a place is "Inbox" and a state is "needs you / waiting on you", which is a workable rule, but it is never written
down anywhere a user sees, and the bell button names the place "Needs you". With the owner's open question (SPEC section 9 item 9)
this is not a build defect; it is evidence for the decision. Recommended: either rename the place everywhere to "Needs you" (the
spec's choice), or keep "Inbox" and call the bell "Inbox" and the state "Waiting for you"; drop the third phrase "waiting on you".

**M4. Project home "Health" says "Passing" when no test ran.**
Page: code project home. 1600 light. Shot: `code-home-decision-open-typed-1600-dark.png` (light theme, despite its name).
Did: opened Notes API home after eight runs that were all "Ended when OrgAI closed" or still open. Happened: tile "Health / Passing /
Last 8 runs" with seven empty rings and one filled. Expected: a tile on a project home reads as test health. Per `Project.md` 5.2 the
value is only "no failed run in the last N"; nothing here ran tests, and stopped runs count as fine. This is the "unknown shown as
good" failure. Recommended copy: "No failed runs" with the second line "Last 8 runs. OrgAI has not run your tests." and "Nothing run
yet" when there are no runs; keep "Passing" for a stored test result only.

**M5. A spending limit chosen on New run is not visible once the run is live.**
Page: Live after Start run from New run. 1600 dark. Shot: `live-after-newrun-start-1600-dark.png`, `live-usage-tab-limit-1600-dark.png`.
Did: New run, Spending limit "$1.00" (the line said "The run pauses and asks at $1.00."), Start run. Happened: the Live
header chips read "Running for 2s, Cost $0.00288, 2 agents, Started just now"; no text on the Live page contained "$1.00" or "limit"
(I searched the DOM). I clicked the Usage tab in my driver but could not confirm what it shows. The user did the careful thing and
gets no sign it took. Expected: "Cost $0.00288 of $1.00" or a "Limit $1.00" chip. This page belongs to the Live stream, so it may be
there and I missed it: say so before filing; the cost chip alone does not carry it.

**M6. Rail at 1024x640: with a decision open, the project list becomes a nested scroller and hides a project.**
Page: shell, every page at 1024x640. Dark and light. Shots: `rail-with-decision-1024-light.png`, `inbox-1024-dark.png`,
`rail-no-decision-1024-light.png` (comparison).
Did: three projects, one decision waiting. Happened: a bell row appears under Inbox and `.ui-side-groups` becomes 151 px
high with 171 px of content (measured), a slim scrollbar appears and "Acme market summary" is half hidden with a scroll arrow. Without
a decision nothing scrolls (0 nested scrollers). With five or six projects only two or three are reachable without scrolling a
box inside the rail, at the moment the user most needs to find a project. Fix: let the rail itself scroll, or move the bell into the
Inbox row (its count is already there), or let the group list take the rest of the height.

**M7. Permission card: one card, two scopes in one reading.**
Page: Inbox, permission message (also Live card and Home inline). 1600 dark. Shot: `inbox-permission-1600-dark.png`.
Did: read the "Edit example.ts" card. Happened: the sentence "Allow for session: auto-accepts file edits until you end this session."
is followed on the same line by a boxed chip "Auto-accept file edits in this project". "Session" and "project" appear together and
read as the same promise; the chip is the rule that "Always allow" would write. "Allow once: this call only." sits below the diff,
away from the buttons it explains. On an engagement's card the order differs again (the "Always allow in this project: switches this
project to Edit freely, ask for commands." line appears, with a third button). Pressing buttons did what each line said, so this is
reading load, not a wrong outcome. Recommended: put the explanation beside its own button: Allow once "This call only."; Allow for
session "File edits, until you end this session."; Always allow "Edit freely in this project, from now on. Change it in Settings."
Drop the chip or label it "Rule it would add".

### Low

**L1. After Create project you land on the Team editor, not Home.** Both kinds, "Start with the default chart", 1600 dark. Shot:
`code-home-first-1600-dark.png` (the name is the post-create page). The first screen of a new project is the org-chart editor with
its catalog; Start run is on Home. Recommended: land on Home with a line "Project created. Your team has 4 roles. Edit the team".

**L2. Engagement team offered in a code project.** New project (code, 1600 dark), "Start from a template" select lists "Code team (4
roles)" and "Engagement team (5 roles)". Expected: only templates that fit the kind.

**L3. "Change the default model" on Chat and the helpers opens Settings at the bottom of General.** Shot:
`chat-change-default-1600-dark.png`. It lands on the Advanced card with the row "Assistant models, Choose". A second model control
sits one line above (the Model chip), so a user who wanted this chat's model sees two controls. Recommended: link text "Set the
default model for Chat and helpers" and highlight the row.

**L4. Engagement top bar name is cut at 1024: "Acme marke...".** Shot: `eng-1024-dark.png`. The kind chip "Engagement · Acme Corp" takes the room
and the name is the first thing to give. Hover title not checked. Let the name win, shorten the chip to "Engagement" and move the client to Home.

**L5. Permission menu shows two names for one mode.** New run, Permissions menu: "Go ahead within the rules ... Mode name: Unattended."
and the chip's accessible name "mode name Ask for everything risky". Plain words everywhere is the rule; the second name is jargon
the user never sees elsewhere. Keep it in a tooltip for the settings that still use it, not in the option text.

**L6. Rail dots are unexplained.** Every rail item has a small grey dot at 1024 (Chat, both helpers, each project); one orange mark
means "needs you". The shots show grey dots on rows with nothing to say. Tooltip says nothing about the dot. Drop the grey dot.

**L7. "1 file not committed" in amber on a fresh repo.** Code home, `main · last commit 2 min ago · nothing unmerged · 1 file not
committed`. The file is OrgAI's own team file, not the user's. Say "Team files not committed" (the Team tab already uses that wording).

**L8. "Merged lately" lists the repository's first commit.** Code home: "initial notes api, +53 -0" is not a merge OrgAI did. Say
"Recent commits" or show only branches OrgAI merged.

**L9. Inbox project filter is a native select.** Light, 1600 dark/light. Shot: `inbox-multi-1600-light.png`. "Show" is the kit's popover,
"All projects" is a browser select with a hard border; they sit side by side. Use the kit's selector.

**L10. Tools helper: the "Let it build a server" switch is 760 px from its label at 1024.** Shot: `tools-1024-light.png`. Label at the
left edge, switch at the right edge of a wide row. Put the switch next to its label or draw a row.

**L11. Home ask box and project ask box look alike and act differently.** Home: "Review and start" (opens New run, "Nothing is
sent yet"); project home: "Start run" (starts at once). Both say so in a line under the button, and the flip to "Review and start"
when a decision waits is explained in a banner ("A decision is waiting in this project. Start run opens New run so you can answer it
first or start anyway there."): good, but see M3 for the same-word concern. Note for the next design pass only.

**L12. New run shows the same estimate twice.** "likely <$0.01 to $0.01 · about 1 min" beside the team strip, then "Likely cost
<$0.01 to $0.01. Likely time about 1 min." under it. Drop one.

**L13. "Scratch area. One assistant." under the Chat box.** "Scratch area" is internal; say "No project. One assistant answers."

## What matched the spec and read well (kept short)

- Start run on a project home: the helper line "Starts a run with these settings and opens Live. Configure run opens New run." was true;
  the chips (Whole team, Opus lead, Go ahead within the rules, No run limit) matched the live run (Opus lead); the draft was kept by
  Configure run. With an open decision the button became "Review and start" with a banner. Empty draft: button disabled, Ctrl+Enter
  does nothing. Engagement Start run also started at once.
- New run: picking "Skip all checks" opened "Let this run act without asking?" with "Keep current" focused and "Use bypass"; keeping
  left the chip unchanged. Changed settings show a "Changed" tag; "$1.00" turned the line into "The run pauses and asks at $1.00."
  Live then showed the chosen Sonnet model and the short Ask mode.
- Inbox: Allow once answered once (double click answered one); "You answered this. It is closed and cannot be answered again.";
  Answered (1) is in Show; Enter on a row moves focus to Allow once and answers nothing; Esc returns to the row; the proposal card
  states what Approve replaces.
- Shell: Back, Forward, Alt+Left all returned in order (Home, Notes API, Inbox, Back to Notes API, Forward to Inbox); Alt+Down and
  Alt+Up reordered projects, announced "Already first in Code projects." at the ends, kept the order across a reload.
- Focus: 40 characters typed in the project's ask box while a permission arrived: focus never left the box.
- No horizontal overflow at either size on any page walked; the only clipped text is ellipsis on long folder names and run names.

## Not driven

- 1440 and 760 wide, and reduced motion or Pause motion (not asked for beyond the two sizes; the earlier streams looked at them).
- Native folder pickers (Browse), "From GitHub" and clone, the Architect setup path (it would run the mock interview; I used "default
  chart" for both kinds), importing a team, the setup-pending and virtual-project fallbacks of Start run.
- Start run falling back to New run because a spending cap is already reached: the mock has no cap at the point I walked; I did
  not set one in Settings. Only the open-decision fallback was seen.
- A double press or held Enter on Start run (project home): single press only. The Inbox double click was driven.
- Inbox: question and plan messages, finished and failed messages, Mark all read, search, Answer in order, Always allow and its undo,
  "Open the run" focus handoff, and Answered after a restart (known: this app session only).
- Pointer drag of a project row, the mouse back button, touch.
- Chat after a long reply, Chat with a folder or team, saved chats, the Skills helper in a conversation (start screen only; the
  Tools helper conversation was driven), the model picker with many models, a connection that is not signed in.
- Screen reader speech; I read live regions through the DOM only.
- Light mode was looked at as screenshots on Home, project homes, New run, Inbox, Chat and Tools helper at 1024; 1600 light for
  Inbox and project home. The remaining pages were measured (overflow 0) but their light shots were not opened one by one.
