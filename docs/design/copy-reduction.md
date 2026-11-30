# Copy reduction (2026-11-30)

Owner request: remove wordiness from every page and consolidate text, to cut clutter. This file is the shared
standard for that pass and for new copy afterwards. Status and what each group changed are appended under
"Implementation notes" by the group that did it.

## What to cut

1. A hint that restates its label or control: delete it ("Theme" / "Choose the theme for the app").
2. More than one helper line per setting, field or card: merge into one, at most one sentence of about 12 words.
3. Page and section intros: remove, or keep one short sentence when the heading alone does not say what the page is for.
4. Stacked notes, banners and captions that say related things: merge into one line.
5. Empty states: a title plus at most one line and the action.
6. Dialog bodies: at most two sentences before the controls.
7. Filler: "Please", "Note that", "In order to", "You can", "This setting", "simply", "currently", repeated subject
   names, explanations of how the feature is built.
8. Explanations of a default the user did not change, and history ("previously", "used to").

Prefer deleting to rewording. Fragments are fine ("Applies to new runs."). Sentence case, no exclamation marks,
no em dashes or semicolons in new copy, industry-neutral wording as before.

## What to keep (shorten at most, never drop the fact)

- What spends tokens or money, what weakens a gate or a permission, what cannot be undone, what leaves the machine.
- Unknown cost is never shown as zero; "unknown" wording stays.
- The actionable part of an error or refusal (what happened, what to do next).
- Accessible names: `aria-label`, `aria-describedby` targets, `title`, alt text, live-region text. If a visible hint
  that an `aria-describedby` points to is deleted, remove the reference too.
- Do not move essential information into a hover-only tooltip.

## What not to change

- Labels of controls, tabs, panes, headings, menu items, command palette entries and decision-card kind names
  (the self-help docs, the application menu and e2e refer to them), unless one is longer than four words.
- `data-testid`s, ids, classes, layout, CSS, logic, props. The only structural edit allowed is removing an element
  that became empty, with the prop or CSS rule that only it used.
- Text produced by the main process, prompts, agent-facing strings, and text shown from user or agent data.

## Tests

For every string changed or removed, search `e2e/`, `src/**/*.test.ts(x)` and `docs/` self-help sources for it and
update assertions in the same change. Prefer a test id to a text match when rewriting an assertion.

## Implementation notes

(appended by each group)

### Group A: shell, run view, decision cards, canvas, shared copy modules (2026-11-30)

Cut or shortened about 75 strings (roughly 15 removed outright, 60 shortened) across the run view, cards, banners and
shared copy modules. What changed:

- Run view: the Plan tab empty note, History empty and filtered-empty lines, Run actions tooltips (Interrupt, End
  session, Org retrospective: the settings path dropped, the spend word kept), the setup-done banner, the run tab "+"
  tooltip, sessions and permission chip tooltips, Transcript empty note, Usage panel notes, the Trends empty state and
  hatch note, the account popover mock line and the five-hour line.
- Cards: Merge review helper, Rule request scope list (the Deny bullet that restated the button is gone), the MCP
  install card (the helper no longer repeats the warning banner; run-only cards have no helper; shorter scope lines),
  the always-allow receipt, proposal apply notes (org chart, schedules), the org chart effect line and roster note
  (`lib/proposalNext.ts`).
- Run hold card: option details and the four confirmation bodies are two sentences at most; each still says it can
  spend, that work is kept, and that project limits still apply. The paused text (`lib/runHold.ts`) is two short
  sentences.
- Team role editor: the description hint (the placeholder says it), the root's "does not report" clause, the slug
  hint, the must-involve description (now "Saved on <manager>."); the `aria-describedby` to the deleted hint is gone.
- Run settings: effort and model help, the bypass and widening confirmation bodies (dropped "Open approval cards stay
  open" and "Nothing is checked", folded into "skips every prompt and check"), the live permission footer, the rerun
  note, the model list load error.
- Banners and misc: offline, sign-in and update banners, command palette no-results, canvas "Applies across the app",
  office empty state and message log empty state, the canvas fold tooltip, remap preview footer, secret clear dialog,
  provider auth hints, saved-rule examples, ignored-rules note, `settingsCopy.ts` Learn-more texts, the plan guard line
  and the engagement worktree states.

- On request from the other groups: `settingsCopy.ts` descriptions (plan guard, five-hour share, subagent depth;
  keep runs, concurrent subagents and run messaging were already one short line), `roleStaffing.ts` staffing, goal
  and review lines, `roleConnection.ts` `BRIDGED_NOTE` ("cannot be messaged" kept), `agentImport.ts`
  `templateChoiceHint`, `weekRecap.ts` `AGENT_TIME_TOOLTIP`, and `secretNotices.ts` vault bodies and
  `START_OVER_WARNING` (renderer-only text; main imports only `appSecretReason`; the move-aside and outdated-copies
  facts stay).

Kept on purpose: every spend, permission, irreversibility and "unknown cost" fact; the shared `permissionCopy.ts`
card sentences and folder trust copy (security-reviewed wording, unit-tested); the Factory Floor fallback notices
(exact spec copy asserted by `factory-floor.mjs`); live model switch status lines (asserted by `model-switch.mjs`).

Left because a held e2e script asserts them: "Every run in this range: work, setup, Ask and saved chats."
(`engagement2.mjs`, Trends scope line) and `MAINTENANCE_ENGAGEMENT_LINE` (`engagement.mjs`). The inline setup lead in
`NewRunPage.tsx` (held file) still has the long wording that `projectKindCopy.ts` `setupLead` now shortens.
