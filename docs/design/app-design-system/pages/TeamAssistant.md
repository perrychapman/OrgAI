# Team assistant: Suggestions pop-up (`TeamAssistant`)

> One pop-up where the Team assistant checks for tools and skills the team could use, shows what it found, and applies it only when you say so.

| | |
| --- | --- |
| Screens | `../screens/TeamAssistant.dark.jpg` (working), `../screens/TeamAssistant.light.jpg`, states `../screens/TeamAssistant.results.dark.jpg`, `../screens/TeamAssistant.applied.dark.jpg` |
| Reference markup | `../reference/TeamAssistant.html` (working), `TeamAssistant.results.html`, `TeamAssistant.applied.html` |
| Generator | `../source/p-teamassist.mjs` (slim bar, `MODAL`, state machine `teamScript`, `FRAMES`), `../source/p-pages.mjs`, `../source/site.mjs` |
| Replaces | the recommendation pane of `src/renderer/src/components/team/TeamAssistantTray.tsx` (`RecommendPane`, `:211-799`) and the tray's fold toggle (`:108-142`) |
| Build stream | P10 Team, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![Team assistant pop-up, working, dark](../screens/TeamAssistant.dark.jpg)

## 1. What it replaces

This page replaces the in-page "Recommend tools and skills" pane and its "Re-check setup" button. Do not keep the old layout, classes or components beside it, and do not keep the two buttons.

Today (`TeamAssistantTray.tsx`): the tray under the chart holds the Ask bar and, folded or open, `RecommendPane`: a "For" select, the buttons "Recommend tools and skills" (`team-recommend`) and "Re-check setup" (`team-recheck`), a checkbox "Also search outside sources (MCP Registry, anthropics/skills, GitHub)", the hint "Recommend uses the AI and counts toward your usage. Re-check is free.", a progress list, results (cards, gaps, dismissed, "What I looked at").

The slim bar on the page (`Team.md`) keeps only the Ask field, a Suggestions button with a count, and the settings icon. Everything else moves into this pop-up.

Kept unchanged:

- The five `capabilitiesApi` calls and the session store: `recommend`, `review`, `lastReview`, `cancel`, `dismiss`, `apply`, `undo`, `restore`, `onProgress` (`lib/capabilities.ts:344-361`); `useTeamAssistantStore` (`store/teamAssistant.ts`); the per-project "outside" choice in `localStorage` (`outsideKey`, `TeamAssistantTray.tsx:48`) and the last-seen stamp (`:56-63`).
- Apply is digest-bound in main: the renderer sends ids only, and sends `access` only when the user changed it (`:385-395`). One undo per project (`docs/agent-notes/assistants-skills.md` "Team assistant").
- Result handling: skills first for a review result (`skillsFirst`), dismissal filtering, `Top 3` cap (`PROACTIVE_VISIBLE`) with "Show all N" for a proactive result or a one-role scope (`:538-560`, `lib/capabilities.ts:270`).

## 2. Layout

A dialog opened from the Team page: `.og-overlay.is-open` over the page, containing `.og-card.og-modal.is-wide` (`width: min(1080px, 100%)`, `orgai.css:718`), `role=dialog`, `aria-label` "Tools and skills for this team". Top to bottom:

1. Title row `.og-card-h`: `h2` "Tools and skills for this team", then a muted status ("Checking…" or "Checked just now · quick check" / "· AI review"), then a close button `×` (aria "Close") at the right.
2. Options row `.og-assist-bar` (wraps): "For" label and selector (flex 0 1 170 px), a segmented control "How to check" (two buttons), a switch "Also look outside your library", then at the right the primary button "Check again" (becomes "Cancel" while working).
3. Note line `.og-assist-note`: one sentence about the chosen mode.
4. Working state `.og-assist-work` (replaces 5 while a check runs): progress steps, an indeterminate pulse, hint "Esc cancels. Anything already found is kept."
5. Results `.og-modal-b.is-assist`: grid with a main column (`.og-modal-main`, scrolls) and a side column (`.og-assist-side`). Below 760 px the side column stacks under the main one (`orgai.css:628`).
6. Footer `.og-dialog-foot`: muted "Nothing is added until you press Apply. Every Apply can be undone." and the primary "Done".

Max height: the card never exceeds the window (`max-height: 100%`); only the results grid scrolls, so the options row and footer stay.

## 3. Elements

### Slim bar (on the Team page; also in `Team.md`)

| Element | Shows | Behaviour |
| --- | --- | --- |
| Suggestions button | "Suggestions" and `.og-count.is-needs` with the open count | Opens this pop-up. The count is the number of open (not applied, not dismissed) recommendations of the held result and must be correct before the pop-up has ever been opened. Today the last review is loaded and a free `review('opened')` is run once per mount inside `RecommendPane` (`:268-291`); move that into a hook mounted with the Team page so the count exists with the pop-up closed. |

### Options row

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| For | `select` (`og-select`) | "The whole team" and each role (names clamped to 40 characters) | disabled while working | Today wrapper `team-scope`, select id `team-scope-select`; follows the chart's selected role until the user picks (`pinned`); "Follow chart" ghost button appears once pinned (`:578-590`). Keep both. Scope filters the shown results client-side (`roleId` filter, `:538-542`) and, for AI review only, is sent as `scope.roleId`. |
| How to check | `.og-seg`, `role=group` "How to check" | "Quick check · free" and "AI review · uses your plan" | `is-active`; default Quick check | Chooses what Check again calls (section 4). |
| Also look outside your library | switch `.og-switch`, `role=switch` | off by default; saved per project | disabled while working | Today a checkbox `team-include-outside`, label "Also search outside sources (MCP Registry, anthropics/skills, GitHub)", description "Searches the internet. Unverified." Keep the saved value and `includeOutside` on both calls. Use the board label with the code's description as the row hint. |
| Check again | `.og-btn` (`is-primary` when idle) | "Check again" idle, "Cancel" while working | | Runs the chosen check or cancels it. Keep ids `team-recommend` (the primary check) and `team-cancel`. `team-recheck` is retired. |
| Mode note | `.og-assist-note` | Quick: "Quick check matches your library to each role by what the role does. Free, takes a few seconds." AI: "AI review reads the repository and past runs to choose. Counts toward your usage, likely under $0.10." | | The board's "likely under $0.10" is invented. Show no figure unless the app has one; the code's wording is "counts toward your usage" (`TeamAssistantTray.tsx:632`). Unknown cost is never shown as zero or as a made-up bound. |

### Working state

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| Steps | `.og-psteps` with `.og-pstep` (`is-done`, `is-now`) | board: four fixed steps (Reading this repository, Checking your library and this computer, Looking at past runs, Matching what it found to roles) | Not the code. The code shows one row per source from progress events (`foldProgress`, one row per label, `lib/capabilities.ts:136-164`): "Checking Copilot skills", "Checking your library", "Checking this project", "Checking the curated connectors", "Searching the MCP Registry", "Searching anthropics/skills on GitHub", "Choosing what fits each role" (AI only), each with a state (running, done with count, "(skipped)", "(failed)", "(busy)"). Build the steps from the events with the board's styling. With no event yet: "Starting…" (AI) or "Re-checking…" (quick). Keep `team-progress`. |
| Pulse | `.og-pulse.is-on` | indeterminate bar | Stops under reduced motion. |
| Hint | `.og-hint` | "Esc cancels. Anything already found is kept." | Esc cancels (`:376-381`, announce "Cancelled. Anything already found is kept."). |
| Live region | `aria-live=polite` | "Looking at this repo and your tools." / "Re-checking the setup." then "Found N recommendations and M gaps." (prefixed "Partial results: " when partial) | Keep `team-announce`. |

### Results (main column)

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| Heading line | `h3.og-sect-h` and muted text | "3 to review" (or "N to review for {role}", or "Top 3 to review..." when capped; "Nothing left to review" at 0) and "2 new since your last run" | Strings from `resultsHeadText` and `sinceLine` (`lib/capabilities.ts:305`, `:273`); the since line shows only for a review result with something open (`:559`). Keep `team-results-head` (focus target after a check), `team-since`. A link "and N gaps" (`team-gaps-jump`) moves to the Gaps block. |
| Suggestion | `article.og-sug` accordion | header button: kind icon (`k-skill`, `k-plug`, `k-web`), name, "For {roles} · {one line}", kind and source tags, chevron; body when open | One open at a time; the first is open; Apply or Dismiss opens the next open one (board script: `next()`). Height animates (`motion-collapse`). Replaces the always-open `CapabilityCard` list. |
| Body: why | `p.og-p` | the recommendation reason | Untrusted model text: plain text, at most 300 characters (`CapabilityRecommendation.reason`). |
| Body: command | `.og-code`, tag | "This exact command gets added", the full command in a code block, tag "Runs code on this computer" | Only for items with a command. Today the label is "Runs code on this machine" (`lib/capabilities.ts:48`, `capability-runs-code`) and the command sits in a "Show command" disclosure (`capability-command`). Show the command open in the body (board) with the code's tag text; the full command is unclamped with control characters stripped (`stripControl`). Plain text. |
| Body: Good to know | `.og-label` and tags | e.g. "Needs sign in", "Sends requests to the internet" | The flags from `allFlags` (`lib/capabilities.ts:68`: runsCode, scripts, canChange, remote, unverified, partial, needs). Keep `capability-needs`. |
| Body: Give it to | role chips (`aria-pressed`) | one chip per role, tick when chosen | Replaces the "Roles (N)" disclosure; same `chosen` state. |
| Body: Access | `.og-seg` "Can read" / "Can read and change" | only for items with access to offer | Offered only when every chosen role has a tool that can change things (`fullAllowed`); otherwise the hint "Read-only: a chosen role has no tool that changes things." Choosing full shows "Lets {role} change things." Keep `capability-access`. |
| Body: actions | `.og-btn.is-primary.is-sm` Apply; `.is-ghost` Dismiss; ghost "Details" at the right | | Apply calls `capabilitiesApi.apply`. Details (location, URL) only for curated, registry and GitHub items (`locationInDetails`), `capability-details`. Keep `capability-apply`, `capability-dismiss`, `capability-card`, `capability-source`. |
| Applied row | `.og-sug-done` | green status "Added to {roles}", item name, "Finish setup" when a sign-in is still needed, Undo | Row turns green in place. "Finish setup" calls `openConnectorSetup` or `openProjectMcp` (`:525-534`); keep `capability-setup`. Undo calls `capabilitiesApi.undo`; if it is no longer possible: "can no longer be undone" text, `capability-undo-gone`. Keep `capability-applied`, `capability-undo`. |
| Dismissed row | `.og-sug-gone` | "Dismissed **{name}**" and Undo | Undo calls `restore`. Keep `capability-dismissed`, `capability-dismiss-undo`. |
| Show all | `.og-btn.is-sm` | "Show all N" | Only when capped. Keep `team-show-all`. |
| Banners and lines | `.og-hint`, banners | fallback "Recommended without the AI because {reason}." + "These matches use keywords only."; "Partial results: the search stopped early."; per-source problems; empty states "N signals from past runs will inform the choice." and "Nothing matched {scope}. Add one from What it can use, or ask the Architect." with "Open the Architect"; error "Could not finish" with "Try again" | Not on the board. Not designed: keep, show them at the top of the main column. Keep `team-fallback`, `team-partial`, `team-source-problem`, `team-empty`, `team-no-match`, `team-error`. |

### Side column

| Block | Shows | Behaviour |
| --- | --- | --- |
| Gaps (count) | hint "What a role needs that nothing in your library covers."; one tile per gap: "**{Role}:** {need}", buttons "Ask the Architect", "Dismiss" | Gap text is the assistant's untrusted text: plain text. "Ask the Architect" opens the Architect dialog (`onDesign`, `setArchitectOpen(true)`); the pop-up stays open behind it or closes first (not designed; keep focus return). Dismiss hides the gap for this session (`gapsHidden`). Keep `capability-gaps`, `capability-gap`. The hint sentence is the board's: the code's heading is "Gaps" only (`CapabilityGaps.tsx:23`). |
| What was checked | rows "{source}" and a mono status | board: five fixed rows ("This repository 3 found", "Your library 8 found", "This computer 2 found", "Past runs 12 signals", "Outside sources not searched"). Code: the sources of the result (`result.sources`, label clamped to 60 characters, status "N found", "nothing usable", "not present", "skipped", "busy", "did not answer") in a disclosure "What I looked at" (`team-looked`). Build as an always-visible block of those rows. "Past runs" signals come from `summary.evidenceCount` ("N signals from past runs will inform the choice."). |
| Dismissed (count) | name and "Restore" | `DismissedList`: persisted plus session dismissals (`:547-570`); Restore calls `capabilitiesApi.restore`. Keep `team-dismissed-toggle`. |

## 4. Interactions: what each button calls

Today's two buttons and what the merged flow maps to:

| Control today | Call (renderer) | IPC | Spends? | Scope |
| --- | --- | --- | --- | --- |
| "Recommend tools and skills" (`team-recommend`, `TeamAssistantTray.tsx:607`) | `run('recommend')` then `capabilitiesApi.recommend(projectId, requestId, outside, roleId)` (`:344-346`, `lib/capabilities.ts:345`) | `capabilities.recommend` with `scope: { roleId }` | Yes. One-shot model completion on the everyday tier, with a deterministic keyword fallback when the AI fails (`docs/agent-notes/assistants-skills.md:115-119`). Counts toward the user's plan. | Role or whole team |
| "Re-check setup" (`team-recheck`, `:610`) | `run('recheck')` then `capabilitiesApi.review(projectId, 'manual', requestId, outside)` (`:347`, `lib/capabilities.ts:347`) | `capabilities.review` with `trigger: 'manual'`, no `useModel` | No. Discovery and matching only; `runModel` is false unless `useModel` is set or a run-ended review is allowed to (`src/main/capabilities/service.ts:1105`, `:1229`). A manual re-check merges with the pending list and the held recommend result instead of replacing it. | Whole team (no scope sent; the For selection only filters what is shown) |

Merged flow:

| New control | Calls | Spends? |
| --- | --- | --- |
| Check again with "Quick check · free" selected (the default) | exactly the "Re-check setup" call: `capabilitiesApi.review(project.id, 'manual', requestId, outside)` | No |
| Check again with "AI review · uses your plan" selected | exactly the "Recommend tools and skills" call: `capabilitiesApi.recommend(project.id, requestId, outside, roleId)` | Yes |
| Cancel (same button while working), Esc | `capabilitiesApi.cancel(requestId)` (`:372`) | n/a |

No IPC, shared type or main change is needed: both existing calls are kept and the segmented control only chooses one. (`TeamReviewInput.useModel`, `src/shared/types.ts:5240-5241`, would let `review` run the model too; the CLI uses it (`src/cli/commands/org.ts:754`) but the renderer wrapper does not pass it. Do not switch to it: its merge semantics differ from `recommend`, and the AI path would lose role scope.)

Rules for the spending call:

- The AI review is opt-in. The default selection on every open is Quick check; do not remember the AI choice between openings, so a stale choice never starts a paid check.
- AI review is two deliberate steps (choose it, then press Check again). Ignore key-repeat on Check again (a held Enter must not start a second paid check once the first ends); the button is disabled while working.
- The note under the options states the cost in words. No figure, no "free" claim on the AI side.
- CLAUDE.md: "An action that spends or weakens a gate opens New run or asks, with key-repeat guards". The explicit mode choice plus the note is the ask; the cost of one completion is small and has no per-run budget gate. The change moves the spend entry point and changes the default, so it needs the Reviewer.

Other interactions:

| Interaction | What it does | Status |
| --- | --- | --- |
| Open the pop-up | shows the last result at once (from the store), starts nothing. | Changed. Today the pane starts nothing either, but `review('opened')` runs on Team open (free, throttled in main); keep that. |
| × or Done | closes the pop-up. A running check keeps running and its result is stored (`update(project.id, ...)` runs even after leaving, `:351-352`); the bar's count updates. | Changed |
| Esc | while a check runs: cancels it and keeps what was found; otherwise closes the pop-up | Exists (cancel), Changed (close) |
| Open a suggestion | accordion open by height | New (was always open) |
| Role chip toggle | changes the roles it will be given | Exists (checkboxes before) |
| Access segmented | changes `access` sent to apply | Exists |
| Apply | `capabilitiesApi.apply`; row becomes the applied row; focus lands on the next Apply (`:453`) | Exists |
| Dismiss | `capabilitiesApi.dismiss(projectId, recId, candidateId)`; failure is silent (`.catch`, `:445`); row becomes the dismissed row | Exists |
| Undo (applied or dismissed row) | `undo` or `restore` | Exists |
| Finish setup | opens the connector's sign-in or the project connection form | Exists |
| Ask the Architect (gap) | opens the Architect dialog | Exists |
| Show all | shows the rest | Exists |
| Restore (side) | `restore` | Exists |
| Gear on the bar | project settings, Team assistant (Off / Free checks / AI suggestions for the automatic after-run review) | Exists (`:126-132`) |

## 5. New functionality

| Item | Needs |
| --- | --- |
| Merge into one flow with a mode choice | Renderer only (both calls exist) |
| Pop-up with accordion, side column, always-visible sources | Renderer only |
| Slim bar count available before first open | Renderer only: hoist the load of the last review and the `'opened'` review out of the pane (`:268-291`) |
| "Quick check is the default" | SPEC section 9 item 10: approved with the canvas on 2026-12-11 |
| Showing the "likely under $0.10" bound | Not available: nothing computes it. Do not build it unless the main process returns an estimate (then main work, and the Reviewer). |

## 6. Copy

Exact board strings: "Tools and skills for this team"; "Checking…"; "Checked just now · quick check" / "Checked just now · AI review"; "For"; "The whole team"; "Quick check · free"; "AI review · uses your plan"; "Also look outside your library"; "Check again"; "Cancel"; "Quick check matches your library to each role by what the role does. Free, takes a few seconds."; "AI review reads the repository and past runs to choose. Counts toward your usage, likely under $0.10." (drop the figure, section 5); step labels (sample); "Esc cancels. Anything already found is kept."; "{N} to review"; "Nothing left to review"; "2 new since your last run" (real: "N suggestion(s) since your last run"); "This exact command gets added"; "Runs code on this computer"; "Good to know"; "Give it to"; "Access"; "Can read"; "Can read and change"; "Apply"; "Dismiss"; "Details"; "Added to Reviewer"; "Finish setup"; "Undo"; "Dismissed"; "Gaps"; "What a role needs that nothing in your library covers."; "Ask the Architect"; "What was checked"; "Dismissed"; "Restore"; "Nothing is added until you press Apply. Every Apply can be undone."; "Done".

Differences from the code, with the winner:

| Board | Code | Use |
| --- | --- | --- |
| Runs code on this computer | Runs code on this machine | code (flag) |
| Also look outside your library | Also search outside sources (MCP Registry, anthropics/skills, GitHub) | board label, code description as hint |
| Tags "On this computer", "Your library", "Curated list" | `On this computer: {label}`, "Your library", curated and registry origins via `sourceLabel` (`lib/capabilities.ts:84-88`) | code |
| Sample names (code-review, GitHub, Web fetch, Slack) and role names | invented | do not copy |
| 2 new since your last run | "N suggestions since your last run" | code |

## 7. Motion

SPEC 14.4 Team: the pop-up rises and scales in as the backdrop fades (`dialog`, `og-pop-in`); a suggestion opens by height (`motion-collapse`); Apply turns its row green in place. Steps tick one by one; the pulse runs while working. Reduced motion removes all of it (`orgai.css:629`).

## 8. Accessibility

- `role=dialog`, `aria-label`, focus trapped; focus goes to the Check again button or the first suggestion's Apply when results exist; on close focus returns to the Suggestions button.
- Esc: cancels a running check first, then closes.
- The working region and the progress list are `aria-live=polite` (`team-announce`); results announce "Found N recommendations and M gaps."
- Each suggestion header is a button with `aria-expanded`; role chips use `aria-pressed`; the mode control is a labelled group; the outside switch is `role=switch`.
- Focus after Apply moves to the next Apply, after Dismiss to the dismissed row's Undo (`:453-470`); keep this behaviour.
- A decision card never takes focus from a text field: results arriving do not pull focus out of the For selector or the Ask field.
- Colour is never the only signal: "Runs code on this computer" is text.

## 9. Tests

e2e `e2e/team.mjs`: opens the tray and clicks `team-recommend` (`:38`, `:484`, `:749`, `:1458`), `team-recheck` (`:539`), waits for `team-recommend-pane[data-phase]` (`:540`, `:750`, `:1459`), checks the fold at short windows (`:1402`: "folded: the recommendations are hidden"), and drives `capability-card`, `capability-apply`, `capability-dismiss`, `capability-undo`, `capability-dismissed`, `capability-dismiss-undo`, `capability-applied`, `capability-command`, `capability-runs-code`, `capability-access`, `capability-needs`, `capability-source`. `e2e/layout.mjs:125` asserts `.editor .frame-tray [data-testid=team-recommend]` exists. `e2e/org-change.mjs` uses `team-assistant`.

Update in the same change: open the pop-up through the Suggestions button first; replace `team-recheck` clicks by choosing "Quick check" and Check again; remove the short-window fold assertion (`team.mjs:1402`) and the `.frame-tray` selector (`layout.mjs:125`); keep the `capability-*` and `team-*` result ids. Add checks: default mode is Quick; AI review is not remembered across openings; Esc cancels before it closes; the count shows with the pop-up never opened.

Unit tests: `lib/capabilities.test.ts`, `store/teamAssistant.test.ts` stay valid. Add one for the mode-to-call choice if it is made a pure helper.

## 10. Done when

- [ ] Working, results and applied states match `../screens/TeamAssistant*.jpg` at 1440 px and 760 px, dark and light (light exists for the main state).
- [ ] The page has no "Recommend tools and skills" or "Re-check setup" button.
- [ ] Quick check calls `capabilities.review` (manual) and AI review calls `capabilities.recommend`; neither call changed.
- [ ] Quick check is selected on every open; AI review needs an explicit choice and shows its cost in words.
- [ ] Every row of section 3 is present with its test id; banners and empty states are shown.
- [ ] Apply, Dismiss, Undo, Restore, Finish setup, Show all, Cancel behave as today.
- [ ] Nothing from `RecommendPane` layout remains; typecheck, unit suite and `team.mjs`, `layout.mjs`, `org-change.mjs` pass.

## 11. Not designed or not verified

Not designed: keep today's behaviour.

- The error, fallback, partial, source-problem and both empty states (listed in section 3).
- The scope's "{n} waiting for the whole team" tail in the heading (`resultsHeadText`).
- Whether the pop-up closes when "Ask the Architect" opens the Architect dialog.
- The sources block when no check has run yet.
- Light screens for the results and applied states.

Unverified:

- That the four board steps match any real event sequence; the build uses the real events.
- That `review('manual')` without `useModel` never calls a model in every path: read at `service.ts:1105` and `:1229` only, not run.
- The cost of one AI review: no figure exists in code; the board's "under $0.10" is unsupported.
- Whether the 20,000-token `teamReview.tokenBudget` applies to a manual `recommend`: the notes say a manual recommend has no budget (`assistants-skills.md:189`), unchecked here.
- Live providers: the AI path is covered by fake-adapter tests only (CLAUDE.md).

Open question for the owner: SPEC section 9 item 10 (Quick check as the default, AI review opt-in). This spec follows it.
