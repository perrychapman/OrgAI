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

### Group B1: Settings pages

Files: `views/AppSettingsView.tsx`, `components/settings/*` (General, Appearance, Canvas, Branch rules, Work copies, Limits,
Permissions and mode cards, Maintenance, Model prices, Engagement plan, Context notes, Allowed folders, CLI row),
`components/updates/UpdatesSection.tsx`, `components/templates/*`, `components/kit/*`, `lib/settingsMenu.ts` (pane
subtitles), `lib/updates.ts` (manual-update notes), `lib/cliCommand.ts`. About 45 strings shortened, 12 removed (the
autosave line, the Appearance preview note, the Costs lead and hints that restated their label). A Keep-awake hint
was deleted together with its `describedBy`. Held: `FolderTrustSection` and `lib/folderTrust.ts` (gate wording, shared),
`StaffingSettings` text (`lib/roleStaffing`), and `settingsCopy` strings (group A). `e2e/connections.mjs` assertions for
the Costs lead and the New projects lead were updated.
