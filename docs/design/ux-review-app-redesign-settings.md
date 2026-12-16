# UX review: redesigned App settings, AI providers and Project settings

- Reviewer: UX Researcher (post-landing walk, `docs/design/app-design-system/ORGAI.md` section 1).
- Build: `f13e355c` (`npm run build` on this worktree, clean).
- How it ran: built app, `ORGAI_MOCK=1`, throwaway data dir per launch, driven by a throwaway script on `e2e/lib.mjs` (not committed). 1024x640 and 1600x1000, dark and light, all seven App panes and all six project panes at each. One keyboard-only pass on Project Permissions, the settings search and App General. "Sign in with GitHub" walked with `ORGAI_MOCK_DEVICE_SIGNIN=pending` up to the code step. No sign-in to any provider.
- Compared with: `pages/Settings.md`, `pages/Providers.md`, `pages/ProjectSettings.md`, `impl/F8.md`, `impl/P13.md`, `impl/P14.md`, `impl/P15.md` (their "Where it differs" and "Open" lists are not repeated as findings unless the harm is bigger than the note says).
- Screenshots: `e2e/shots/ux/appsettings/` (gitignored; `app-<pane>-<w>-<theme>.png`, `proj-<pane>-<w>-<theme>.png`, `prov-*`, `tools-github-*`, `task-*`, `tall-*`).

## Verdict: PARTLY FIXED (good; no High)

All three pages are complete: every setting I looked for exists, nothing overflows the window or the document at either size or theme (scripted check on every pane, plus every dialog fits inside the window and Escape returns focus to the control that opened it). "Saved" appeared only after a real save (checked against the stored value for monthly limit, permission mode, Warn me at, motion). Skip all checks asks first; cancelling changed nothing. No High finding: nothing a user can do today is lost or hidden. The Medium findings are mostly words (three names for the same model tiers, jargon in the GitHub and proxy dialogs), the settings search missing the two things a spending-minded user types ("warn", "monthly"), and the nav card eating 40% of a 1024x640 screen.

## Task results

| Task | Found? | Steps | What misled / what it said |
| --- | --- | --- | --- |
| Monthly limit for a project | Yes | Open project, Settings tab, Spending limits, "One month" (3 clicks). Typing 50 and Enter showed "Saved", the meter line "0% of the $50.00 monthly limit" appeared | Searching "monthly" finds nothing (M2). A day limit of $80 above a month limit of $50 is accepted silently (L3) |
| Change permission mode, notice what it asks | Yes | Project, Settings, Permissions, click a tile (3 clicks). "Saved" shows, "In this mode" card re-states what asks (good) | Each tile has two names (M3). Skip all checks opens a dialog first, "Keep current" focused (good). Moving to Edit freely or Never ask saves with no question (known, OPEN-QUESTIONS 9) |
| Connect a provider, find its models and tiers | Yes | App settings, AI providers, tile "Settings" or "Connect" opens a pop-up; tiers and models are in its right column | OpenAI pop-up says "No models yet. Models and tiers appear here once OpenAI is connected." (clear). Connect and Settings sit side by side and open the same pop-up, so the difference is unclear (L5). Not signed in (by brief) |
| Add a tool, "Sign in with GitHub" up to the code step | Yes | Settings, Tools and services, GitHub tile "Sign in", "Sign in with GitHub", code step (4 clicks). Shows code MOCK-2468, Copy code, github.com/login/device, "Expires in 15 min", footer "Waiting for GitHub...", Cancel | Dialog text is heavy and technical (M4). Cancel and Escape both leave the tile back at "Sign in" and return focus (good) |
| Turn motion down | Yes | Settings, Appearance, Motion, "Always reduce" (3 clicks) or search "motion" (1 hit). `data-reduce-motion=on` and "Saved" | "Match my computer / Always reduce" is clear |
| From a project's settings search, reach an app setting | Yes | Type "motion", Enter on the hit: lands on App Appearance, focus on the pane heading. "provider" lists project Models first, then App AI providers | "Warn me at" is not found by search; the Spending limits pane has a link line that does reach it (lands on the "Spending" card, focus on its heading) |

## Findings

### Medium

**M1. Three different names for the same model tiers.**
- Page and state: App General > Advanced (Orchestrator and Report starting tier), Tools and services > Services intro, AI providers > Anthropic pop-up, Project Models > Role models. 1600x1000 dark (also seen at 1024x640 and in light).
- Did: read each place that picks or names a tier.
- Happened: General says "Top tier (Fable)", "Deep tier (Opus)", "Everyday tier (Sonnet)", "Fast tier (Haiku)". The Tools helper line says "It uses Deep tier (Opus)". The provider pop-up and Project Models say "Most capable / Advanced / Standard / Fast" (Orchestrator shows "Anthropic · Advanced", Role models hint says "Everyday tier: sonnet"). "Advanced" in the new words is the "Deep" of the old ones, and "Everyday" is "Standard".
- Expected: one set of plain words everywhere, model names only as secondary detail.
- Recommended: use the provider pop-up words in General: "Most capable (Fable)", "Advanced (Opus)", "Standard (Sonnet)", "Fast (Haiku)"; Tools line: "It uses an Advanced model (Opus) and counts toward your usage."; Role models hint: "4 roles use Anthropic by default · Standard: sonnet".
- Shot: `tall-general-1600-dark.png`, `prov-anthropic-1024-dark.png`, `proj-models-1024-dark.png`.

**M2. Settings search does not find "Warn me at" or spending words.**
- Page and state: App and Project settings search, 1600x1000 dark.
- Did: typed "Warn me at", "warn", "monthly", "spending limit", "github" in each search.
- Happened: no results for "Warn me at", "warn", "monthly", "github". "spending limit" finds only the project panes (Spending limits, Plan guard). The Warn me at setting is in App General > Spending and the project Limits pane says it lives there, but search never leads to it. (Known in P13 Open as an atlas gap; it matters more than the note says because a person looking for a limit has no other way to find where warnings are set, and "monthly" finds nothing at all although the field is labelled "One month".)
- Expected: "warn", "monthly" and "limit" lead to Spending limits and to General > Spending.
- Recommended: add an atlas surface "Warn me at" under App > General > Spending with keywords "warn, alert, budget, limit, percent"; add keywords "monthly, month, daily, day, budget, cap" to Project > Spending limits. No-result text should say: "Nothing matches "monthly". Try a shorter word, or open Spending limits."
- Shot: `task-warn-link-landed.png`.

**M3. Every permission mode has two names.**
- Page and state: Project Permissions, "How much the team asks you", 1600x1000 dark.
- Did: read the tiles.
- Happened: "Ask before risky actions" with mono text "Ask for everything risky"; "Edit freely, ask for commands" / "Auto-accept edits"; "Go ahead within the rules" / "Unattended"; "Never ask" / "Never ask"; "Plan only" / "Plan only"; "Skip all checks" / "Bypass all prompts". The two lines read as two different modes. "Ask before risky actions" with "Ask for everything risky" even sounds contradictory. App General lists the same modes in the opposite order (fewest prompts first). The meaning is also hard to read: "Never ask" refuses anything a rule does not cover (the tile says so, a first-timer may still expect it to allow everything).
- Expected: one name per mode; the exact technical name only as a tooltip or the "Learn more".
- Recommended: drop the mono second line, keep the sentence; rename "Never ask" to "Never ask, refuse instead" and use the same order in General and in the project pane.
- Shot: `proj-permissions-1600-dark.png`, `task-perm-more.png`.

**M4. The GitHub sign-in dialog is a wall of text with technical terms.**
- Page and state: Tools and services > GitHub > Sign in, 1024x640 dark and light, 1600x1000.
- Did: opened the tile, scrolled the dialog.
- Happened: four radio choices, each a paragraph (read-only / full access, token read-only / full, own app read-only / full) with "permission that includes writing", "GitHub's "repo" scope", "a header OrgAI sends (X-MCP-Readonly)". At 1024x640 only the first two choices are visible before scrolling. The green "Sign in" chip beside "by GitHub" looks like a connected state, not an action. The primary button repeats the dialog title ("Sign in with GitHub"). Once the code step shows, the code, Copy and Open GitHub are clear and in view at both sizes, but the choices still sit under it.
- Expected: a short default (read-only, one sentence), the rest behind "Other ways to connect".
- Recommended copy: first option "Sign in, read only (recommended). Agents can look things up in GitHub but cannot change anything." Second: "Sign in, read and change. Agents can also create and edit things in your account." Put the "repo scope" and "X-MCP-Readonly" sentence behind a "Technical details" disclosure. Chip text "Not signed in". Button "Get a sign-in code".
- Shot: `tools-github-1024-dark.png`, `tools-github-code-1024-light.png`.

**M5. At 1024x640 the nav card takes 40% of the screen before any setting.**
- Page and state: every App and project pane, 1024x640 dark and light.
- Did: opened a pane at 1024x640.
- Happened: the nav stacks above the pane (as the spec says at 1100 px or less) and is 250 px tall and half the width. The first card starts at y=383 of 640; "Your providers" shows only its first tile row; "Spent in December" is half hidden. The nav scrolls away with the page, so switching pane means scrolling up first. The context row (sentence, search) stays at the top.
- Expected: the settings are visible on first paint.
- Recommended: at this height make the nav a horizontal row of tabs (the 760 px layout) or keep it beside the pane at 1024 px. Spec ProjectSettings/Settings section 2 should be revisited for short windows, not only narrow ones.
- Shot: `app-connections-1024-dark.png`, `proj-limits-1024-light.png`.

**M6. "orgai command" row on About is confusing.**
- Page and state: About and updates, development build, 1024x640 and 1600x1000.
- Did: read the last row.
- Happened: "orgai command. Installs the terminal command with npm." then buttons "Install" (primary) and "Remove the old orgai command", then the line "Old OrgAI app command (no longer works)" and a code line `npm install -g orgai-cli@next`. A first-timer cannot tell if anything is installed, why a Remove button is offered next to Install, or which of the two lines to run.
- Expected: one state and one action.
- Recommended: show "Not installed" and only "Install" when nothing is installed; show "Remove the old command" only when an old command was found, with its own sentence: "An old orgai command from an earlier OrgAI is still on this computer. It no longer works." Label the code line "Or run this in a terminal:".
- Shot: `tall-about-1024-light.png`.

### Low

**L1. "Data folder" label is overlapped by its path box on General (1600x1000 dark).** The row title is cut off at its lower edge by the path chip (`tall-general-1600-dark.png`). Give the row its normal spacing as About does.

**L2. Provider tile line is cut with "Plan 85% us…" at both sizes.** "Default for new projects · Not used by a project · 5 models · Plan 85% us…" is ellipsised (1600 dark: `prov-pane-1600-dark.png`; at 1024 the line is cut at "Plan 85…"). The plan use is the useful fact; put it on its own line or drop "Not used by a project" first.

**L3. A day limit above the month limit is accepted silently.** Month $50, day $80 both saved with "Saved", no hint. Recommended hint under One day: "This is more than your monthly limit, so the monthly limit will stop runs first." A negative number typed into a limit (-5) is dropped with no message (value returned to empty, nothing saved).

**L4. Pane foot "0 of 20 proxies · Refresh all" hangs outside the card and Model prices is a bare heading.** (`prov-pane-1600-dark.png`.) "Refresh all" with zero proxies does nothing a user can see; show the foot only when a proxy exists. Model prices has no card, so it looks like a different design from Costs above it.

**L5. Provider tile has two buttons, "Connect" and "Settings", that open the same pop-up.** For a not-connected provider the pop-up opens either way; the first-timer cannot tell the difference. Label Connect "Sign in" or drop it and let Settings open the pop-up on the sign-in option.

**L6. Pop-up header repeats itself.** Anthropic pop-up says "Signed in with Claude Code" under the name and "Connected · Claude Code login · 4 models" under that (`prov-anthropic-1024-dark.png`); one line is enough.

**L7. "Default connection for roles" appears as the card heading and again as the sentence inside it (project Models).** Make the sentence "Anthropic (Claude Code login)." (`proj-models-1024-dark.png`).

**L8. "Use" on a template opens a blank New project form (known, P13).** The tile is named "Use Code team: opens New project, where you pick it"; first-timers will expect the template to be chosen. Until preselection exists, label the button "Start a project".

**L9. Add proxy dialog uses gateway words.** "Proxy base URL", "Models endpoint", "Use LiteLLM reporting. The key is sent to the reporting endpoints and needs access to reports." Suggested: "Address of your gateway", "Where models are listed (optional)", "Show cost reports from LiteLLM. Needs a key that may read reports."

**L10. Empty "Your name" has no placeholder.** General > About you shows an empty box; add the placeholder "Your name".

**L11. Colour preview "Approve" button looks disabled.** It is inert by design; label the row "Preview (not clickable)" or give it the normal button look at rest.

## Checks that passed

- No horizontal overflow of the document or the settings scroller, and no element past the window edge, on any of the 13 panes at either size and theme (scripted).
- Every dialog fits the window at 1024x640 (Anthropic, OpenAI, Add proxy, GitHub sign-in, code step: tops at y>=16, bottoms inside 640) and in both themes.
- Escape closes each pop-up and returns focus to its opener (Anthropic settings, OpenAI settings, Add a proxy, the GitHub tile action, New skill).
- Keyboard: nav ArrowUp/Down/Home/End move and select with a visible ring; Tab from the nav enters the pane; permission tiles are one tab stop, ArrowRight does not save, Enter saves; Skip all checks by keyboard opens the dialog with focus on "Keep current", Tab cycles inside, Escape closes, focus returns to the tile, mode unchanged; search: ArrowDown enters the hits, Enter opens, Escape clears and keeps focus in the field. App General Tab order follows the screen top to bottom and then leaves to the page header links.
- "Saved" appears only after a stored change (month limit only after Enter, not while typing; permission mode; Warn me at to 80%; motion).
- Plain words: no ids or provider-internal names beyond the model names the spec allows; untrusted text not seen in the mock.

## Not walked

- 1440x900 comparison with the screenshots and the 760 px stacked layout: not run in this pass (the brief's sizes were 1024x640 and 1600x1000). The overflow script ran only at those two.
- Reduced motion: only the switch and its saved result were checked; motion itself was not looked at.
- Signing in to any provider (OpenAI ChatGPT, Anthropic API key, GitHub finishing step, proxy test and its testing cue), by brief. Device-code failure states (declined, expired) and the success state were not walked; `e2e/connectors-device.mjs` covers them.
- Engagement project panes (Engagement plan, Context notes, Forget, Clear everything), the Mock adapter card's off state, Branches with real report branches, the diff view, Delete branch, Remove OrgAI files, the folder-trust dialog, Runs controls beyond reading them, spend meter with real spend.
- Skills with items, template Duplicate and Remove, Details dialogs, updates states other than "not available in a development build", Licences, the Terminal install row actions.
- Assistant models pop-up, Custom accent, Graph styles, Customise disclosure.
- Screen reader speech, forced colours and contrast measurement.
- A second App settings window and relaunch persistence.
