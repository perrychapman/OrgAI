# Schedules

Recurring or one-off jobs that start a fresh team (work) run on a project or an ask (Chat quick) run at a due time,
without the user present. Desktop app only, only while it is running. Full spec, "As built" notes and the review
history: `docs/design/schedules.md`. Each fact below says how it was checked; "unverified" means no test or run
confirmed it.

## Contract

- `src/shared/types.ts` section "Schedules" (end of file): `Schedule`, `ScheduleTiming` (once / interval / daily /
  cron), `ScheduleTarget` (team on a project, optional single assistant; ask with an optional folder),
  `ScheduleHistoryEntry`, `ScheduleSaveInput`, `SchedulesProposalPayload`, the limits, `SCHEDULES_IPC` (declared like
  `OUTPUTS_IPC`, not spread into `IPC`), `OrgAIApi.schedules` and `onSchedulesChanged`. `Schedule.lastEntry` is the
  newest history entry for list rows. `RunSummary.scheduleId` / `scheduleName` mark a run a schedule started;
  a user's continuation drops them, a usage-limit auto-resume keeps them. `AppSettings.schedulesPaused` is the global
  pause. Proposal kind `'schedules'`.
- `src/shared/schedule.ts` (pure, no dependency): `parseCron` (5 fields, local time), `scheduleTimingProblem`,
  `compileScheduleTiming`, `nextScheduleRun`, `upcomingScheduleRuns`, `describeScheduleTiming`, `cleanScheduleInput`.
  Minimum interval 15 minutes (a denser cron is refused); a cron that never matches is refused. DST: a missing local
  time fires at the next valid minute, a repeated one fires once. Unit-tested with `TZ=America/New_York`.
- Channels: `schedules:list` / `history` (read, every surface), `save` / `remove` / `setEnabled` (configure) and
  `runNow` (operate) are refused on every surface but the desktop; `schedules:changed` is a desktop-only push through
  `DesktopHooks.schedulesChanged`. Unit-tested (dispatcher, registry, params, jsonRoundTrip).

## Main (`src/main/schedules/`)

- `store.ts`: `<data>/schedules.json` (version 1, durable atomic writes, `.bak`); an unreadable file is never
  overwritten and the store goes read-only. Unit-tested.
- `validate.ts`: field rules shared by save, proposal apply and the tool; `effectiveScheduleMode` (the schedule's
  mode, else the target project's) may never be bypassPermissions; `scheduledRunCap` = min(schedule budget, project
  cap).
- `service.ts` `ScheduleService`: save / remove / setEnabled / runNow / history / `applyProposal` (all or nothing,
  refuses an update whose schedule changed since it was proposed) and `fire`, the only place a schedule starts a run.
  It starts runs through `RunManager.start` (team) or `QuickRunService.start` (ask) with the desktop start choices, so
  the catalog, price, permission-mode and folder checks of a user's start apply. A capped scheduled run always gets
  `conversationBudgetUsd`, so main enforces the cap. Nothing is auto-approved: a run that needs approval waits with its
  card. A start is raced against a 5 minute timeout.
- `scheduler.ts`: one timer with an injected clock; started only by the desktop shell (`index.ts`), never on the CLI's
  in-process host. Rules: the slot is marked before the start (no refire after a crash); lateness over 5 minutes is a
  missed slot with at most one catch-up inside 24 h; one run per schedule at a time (a run whose reports still work
  counts as live; a per-schedule starting count closes the double-start race); at most two scheduled runs at once;
  three consecutive failures disable the schedule; the list and the global pause are re-read before every start.
  `ORGAI_SCHEDULE_TEST_TICK_MS` shortens the wake interval only with `ORGAI_MOCK=1`.
- Conversation: harness tools `list_schedules` and `propose_schedule` (`harnessTools.ts`) on the roots of Chat, team
  and single runs on the desktop host; refused on a scheduled run. Main writes the card title, each item's summary
  (target, timing, resolved mode, model, cap or "No spend cap") and next runs. An agent cannot set bypass, a mode
  wider than the target project's, or (from a work run) another project or an ask target. The two tool definitions add
  about 2,400 characters to every work and single run request.
- Mock markers: `[mock:schedule]` (daily 00:00 "Nightly PR monitor") and `[mock:schedule-once]` (once, 10 s ahead);
  replies start APPROVED / REVISE / DECLINED / REFUSED.

## Renderer

History: the page described here (a row card per schedule with its own switch, a History disclosure under each row, a week strip) was replaced by P5 (`docs/design/app-design-system/impl/P5.md`): the TopBar and a context sentence, an ask box ("Describe a schedule", "Runs as", Draft schedule), one transient card (progress, "Drafted for you", or "Scheduled" with Undo for 10 s, `UNDO_MS` in `lib/scheduleDraft.ts`), a table card beside a detail card, and a library pop-up. `ScheduleRow.tsx`, `WeekStrip.tsx` and the schedule colours (`SCHEDULE_COLOURS`, `--chart-s6`) are deleted; every figure reads through `@shared/view/costFormat`. Checked: e2e `schedules`, unit `scheduleDraft.test.ts`; the progress card was not seen in the app (the mock answers at once). The rules below about what a schedule does still hold.

- App view `'schedules'` (`views/SchedulesView.tsx`, `components/schedules/*`, view-model `src/shared/view/schedules.ts`),
  sidebar entry, View > Schedules (`show-schedules`), atlas surface `schedules`. Editor presets map to
  `ScheduleTiming`; a Chat target offers only the Chat permission modes; widening a mode asks with schedule wording.
  History is a disclosure under each row. Proposal body `components/proposals/SchedulesProposalBody.tsx`. Run meta
  shows "Scheduled: <name>". Test ids: `docs/design/schedules.md` 5.1.

## Checked

- Unit tests beside the modules (store, service, `service.review.test.ts` for the review findings, scheduler with a
  fake clock, boot, harness tools, mock markers, view-models).
- `e2e/schedules.mjs` (token-free, in `e2e:free`, mapped in `scripts/e2e-select.mjs`): form create and validation, run
  now, history, pause / resume, edit, delete, ask target, the chat card (approve, decline), a due-time fire, pause all,
  restart persistence. A refused Save focuses the first invalid field on the next animation frame
  (`ScheduleEditor.focusField`), so the script waits for that focus (`focusLanded`) before typing into another
  field: on a slow runner the late frame moved focus to Name between Playwright's focus and insert on the prompt
  (CI run 47346531630, Windows: prompt text appended to the Name, Save refused). The editor `<dialog>` is never
  detached (only its panel unmounts), so waits for it to close use `hidden`.
- Reviewer: renderer approved; main first Block (an idle run with working reports counted as done, stale scheduler
  snapshot, start race, inherited bypass, misleading update card, catch-up freeze), fixed, recheck "Pass with Lows".

## UI overhaul (2026-11-22; `docs/design/ui-overhaul/impl-runtime.md`, `impl-data.md`)

- Cost and history reads (desktop only, `OVERHAUL_IPC`): `runInsights.scheduleCosts()` returns the per-schedule cost (the
  median of the newest 7 history entries that have a cost; none known = `null`, never $0) and a weekly total from the
  scheduler's own timing maths (`shared/schedule.ts compileScheduleTiming`); `runInsights.scheduleHistory(id)` reads the
  history without clearing `unread`. Tests: `schedules/scheduleCost.test.ts`. The Schedules page (table and detail cards, P5) and the
  project Home read them; loading and failure read "Weekly cost…" / "Weekly cost unavailable", unknown stays unknown.
- A scheduled run is a run start of a stored project, so the daily and monthly caps (`runtime/spendGuard.ts`) apply to it
  like any other start (checked by `spendGuard.test.ts`; a schedule firing under a reached cap is not driven end to end).
- `Project.schedulesNearPlanLimit` is stored (desktop saves only, never turned on from another surface) but the scheduler
  does not skip runs near the plan limit, so no control ships. Owner decision pending.
- Notifications: `AppSettings.notifyScheduleFindings` gates the schedule notices, which today are failures and pauses.
- Page: a week strip (`lib/schedulesBoard.ts`, at most 3 time chips a day then "+n more"), a per-row `Switch` named
  "<name>, on/off" (testid `schedule-toggle` kept, the context menu still has Pause / Resume) and a read-only detail
  (`ScheduleDetail.tsx`); Run now, Edit, Delete and History stay on the row.

## App redesign F5 A3 and A4: schedule draft, schedule uses (2026-12-11, issue #83)

Record for the renderer stream (P5): `docs/design/app-design-system/impl/F5-A3-A7.md`. Unit tests with fake adapters and
the mock adapter; no renderer, no e2e of these channels, no live provider.

- `drafts:schedule` (desktop window only, `overhaulIpc.ts` with the app-window check; never on the dispatcher, socket, CLI
  or agents) runs `ScheduleService.draft`: the text (1..2000 characters) and the user's target are checked before any spend
  (the target exactly as a save checks it); the prompt fences the sentence, the project name and the library lines (`skill
  <id> | name=... | in project=yes|no`, at most 60, only ids a save would accept, none for an ask target); the answer is
  read as data (`schedules/draft.ts`: only name, prompt, summary, timing, uses; every other field ignored; at most 100 000
  characters), then checked by the same `cleanScheduleInput` and `scheduleFieldsProblem` a user's save runs. The draft's
  target is the caller's; `enabled` true; no model, budget or end date; a project whose own mode bypasses checks gets
  `permissionMode: 'default'` and a note. Nothing is stored and no push goes out. Checked by `draft.test.ts`,
  `service.draft.test.ts`, `overhaulIpc.test.ts`.
- Spend (shared with `drafts:todos`): `RunManager.completeCapped`, wired as bootstrap `draftComplete` on the everyday tier of
  the target's connection (a stored project's own; Chat's default connection for an ask target or the Chat list, as a
  read-only single assistant in the scratch root). It refuses while quitting, on the harness and skills projects, when the
  stored project's daily or monthly cap is reached, and on a model with no known price (or the adapter's default) when the
  project has any limit (daily, monthly or per-run; mock exempt). Adapter errors are logged and replaced by one fixed
  sentence. `DraftCalls` (`src/main/drafts.ts`) allows one draft per kind, stops it after 120 s or on `drafts:cancel`; the
  adapter gets RunManager's own signal, aborted also by quit, stopAll and project removal (review L5). A priced draft's cost
  counts toward the project's daily and monthly totals and `projects:spend` (`HelperSpendLedger`, `<data>/draft-spend.json`,
  current month, durable; a corrupt file is copied to `.bad` before it is replaced; review M2 and recheck Low). Chat has no
  caps. Checked by `runManager.completeCapped.test.ts`, `helperSpendLedger.test.ts`, `projectSpend.test.ts`, `drafts.test.ts`.
- Bound on what is not counted (review M1 and L1, accepted as non-blocking, fix belongs in the adapters): a draft stopped or
  timed out before the provider reports usage is not counted (Claude reports usage only with its final result; Codex only on
  success), so the caps and `projects:spend` can under-count; no output-token limit is set, so one draft can cost more than a
  per-run cap. Each such draft is user-started from the desktop window, at most one per kind in flight, at most 120 s, and
  refused once a cap is reached.
- A4 `Schedule.uses` (at most 12 `{ kind: 'skill' | 'mcp', libraryId }`, unique): checked against the library on save
  (`scheduleUsesProblem`), refused on an ask (Chat) target, never set or changed by an agent's proposal (stripped before
  cleaning; an update keeps the stored list; a resume or a proposal does not fail on a use that has left the library). At
  fire time `resolveScheduleUses` judges each item against the stored project as it is then: in the library, linked by an
  enabled skill / MCP server with that `libraryId`, and given to a role of the run (single = the root role); the usable ones
  are named to the run in a fenced prompt paragraph, the rest are left out with one main-written sentence each in
  `ScheduleHistoryEntry.notes` and the paragraph. Nothing is linked, granted or enabled; the run keeps every restriction the
  project has (a project that later turns an item off or removes it drops it with a note). The spec's A4 row says uses
  apply to ask and team runs: ask targets are refused (narrower; package default for the owner). Checked by `uses.test.ts`,
  `schedule.test.ts`, `service.draft.test.ts`.
- Mock: complete() markers `[mock:schedule-draft]` (default for the kind: Mondays 09:00, the first skill and tool line
  become uses), `-wide` (adds bypass, another target, a budget, a model and an unknown id, all dropped by main), `-dense`
  (cron every minute, refused by the save check), `-junk` (not JSON), `-fail` (throws). Checked by `mockDrafts.test.ts`.

## Open and unverified

- F5 A3 and A4: not driven by e2e or in the app (no renderer yet); the M1 / L1 bound above; live providers.
- The handover-grace sweep (`service.ts` `sweep()`, `HANDOVER_GRACE_MS`) was written after the last Reviewer recheck
  and has not been reviewed.
- The proposal card's "Spend cap" row shows the schedule's own budget, not min(budget, project cap); the main-written
  summary line is right.
- A `once` schedule that comes due while all schedules are paused is marked Done and never runs.
- Not driven: catch-up after sleep or a closed app, auto-pause, the two-run cap, update / remove / pause / resume
  proposals, OS notifications, the close prompt with pending schedules, both window sizes and themes in e2e, live
  providers, macOS.
