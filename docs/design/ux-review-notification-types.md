# UX review: Settings > General > Notifications (seven types)

Reviewer: UX Researcher. Build: dev 406c340c (`npm run build`, then a script on `e2e/lib.mjs`).
Ran with `ORGAI_MOCK=1`, throwaway data dir, OS notifications off (ORGAI_QUIET). Sizes 1600x1000 and 1024x640 (setContentSize), dark and light (`data-theme`), plus one keyboard-only pass at 1024x640.
Compared with: the brief only (no spec file for this change). Shots and raw results: `e2e/shots/ux/notification-types/` (`results.json`, `walk.mjs`; gitignored).

## Verdict: SHIP WITH FOLLOW-UPS

Mechanics all worked as observed: seven switches, master gating, restore on master-on, save at once, survives leaving Settings and a reload. The weak spots are wording (the master reads as a duplicate of the types, "turn ends" is unclear for a newcomer) and four of seven rows having no description. Nothing blocks a user from reaching "no turn-ended pings, still approvals and failures".

## What worked (observed)

- Section is on General, below "About you". Reaching it needs a scroll at 1024x640 (heading at y=308 of 640), none at 1600x1000.
- Goal task: turning off only "When a turn ends" with Space saved `notifyTurnEnded=false` and left all other types true. Enter toggled it back on, Space off again.
- Tab order: master, Approvals, Questions, Turn ends, Usage limit, Run finished, Run failed, Schedule findings, Play a sound. Logical, no traps. Focus ring 2px solid outline on every switch (`:focus-visible` true), visible in the light shot.
- Accessible names equal the visible titles (role switch). Descriptions are linked by `aria-describedby` on rows 2 to 8.
- Master off: all seven show off and disabled, each with "Turn on notifications above first." Tab skips the disabled switches (master to "Play a sound"). Master back on restored the earlier choices exactly (Turn ends and Run finished stayed off, others on).
- Persistence: after leaving and reopening Settings, and after a page reload, the stored values and the switch states matched.
- No wrapping, truncation or horizontal overflow in any row at either size or theme (rows 56 to 61 px; the section is 580 px tall, 1 px page scroll none).

## Findings

### Medium

**M1. The master switch reads like the list it governs, and its title is wrong once types are off.**
Where: first row, "Notify me when a run needs attention or finishes" (shots `1024-dark-on`, `1600-dark-on`).
User sees: a switch whose title lists only two cases ("needs attention or finishes") above seven switches that cover more (failures, limits, schedules, turn ends). A first-time user cannot tell whether it is a summary of the others or an extra setting, and the task "stop pings for turn ends" may lead them to switch the master off and lose approvals and failures too. No visual grouping separates master from types (same row style, same weight, no indent).
Fix: title "Show notifications" (or "Desktop notifications"); description "Turns every kind below on or off. Shown by your operating system while OrgAI is in the background." Indent the seven rows or add a small subheading "Notify me when:" so the titles can drop the repeated "When".

**M2. "When a turn ends" is jargon and overlaps "When a run finishes".**
Where: rows 4 and 6 (shot `1024-dark-on`; row 6 is below the fold at 1024x640).
User sees: "turn" is not defined anywhere outside the description, which says "The team stopped and is waiting for your reply." A newcomer will read "turn ends" and "run finishes" as near synonyms and cannot predict which one silences the ping after each reply. "Run finishes" has no description at all, so nothing separates the two. This is the ping the brief's user wants to stop, so it is the most important row to get right.
Fix: "When the team replies and waits for me" with description "After each reply, when the team stops and waits for what you say next. Can be frequent in a long chat." And "When a run finishes" with description "When the whole job is done and the run ends." (If the user has no concept of a turn, avoid the word everywhere in this section.)

**M3. Four rows have no description, so they look unequal and two titles are not self-explanatory.**
Where: Usage limit, Run finished, Run failed (rows 5 to 7; also "Schedule findings" is the only other row with a one-line description of silence).
User sees: rows about 5 px shorter than the described rows and an uneven rhythm. For screen readers `aria-describedby` points at ids that do not exist in the DOM (`notify-notifyUsageLimit-row-desc`, `...RunFinished...`, `...RunFailed...` returned MISSING), so they get a dangling reference (code-confirmed by the observed ids; no screen reader was run).
Fix: add one-liners, for example: Usage limit "The provider's limit paused the run. It continues when the limit resets or you resume it." Run finished "The job is done and the result is ready." Run failed "A run stopped on an error." And pass `describedBy` only when a description exists.

### Low

**L1. Master switch has no `aria-describedby`.** Its description is not linked (row has no id), unlike the seven rows. Give the row an id and `describedBy` like its siblings.

**L2. "Play a sound" sits inside the same card and is not disabled when master is off.** Observed: after master off, the sound switch stays enabled (Tab goes master to Play a sound). It is a different mechanism (in-app chime) so this may be intended, but the card gives no cue. Fix: move it under its own subheading "Sound" or describe it: "A short chime inside OrgAI, even with notifications off."

**L3. Disabled state loses information.** With master off, every type shows off, and the "Turn on notifications above first." text replaces the real description, so the user cannot see what they chose before. Observed: choices are restored on master-on, but nothing says so. Fix: keep the real description and put the hint in the row's `hint` slot, or show the switches in their saved position dimmed; add "Your choices are kept." to the master description.

**L4. Section length at 1024x640.** The card is 580 px tall; at 1024x640 only the first four rows show without scrolling and the master and Play a sound are never on screen together. Acceptable for settings, but consider the grouping in M1 and a "Needs you" versus "Status updates" split (Approvals, Questions, Usage limit as "Needs you"; Turn ended, Finished, Failed, Schedule as "Updates") to make the goal task a one-glance decision.

## Not driven / not checked

- Real OS notifications and the sound itself: the test app runs quiet. Which events fire which type was not exercised.
- Screen reader speech: only DOM names, descriptions and roles were read.
- The 1600x1000 light capture came out dark (theme set before the view settled); light was seen at 1024x640 only (`1024-light-on`, `1024-light-master-off`). Light at 1600 not confirmed by eye.
- The keyboard focus shot `kb-focus-turnended.png` was taken but focus styling was judged from computed style plus the light master-off shot.
- Runs with real events (approvals, failures, schedules) were not started, so wording against real states was not checked.
