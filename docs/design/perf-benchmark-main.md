# Main-process performance benchmark (2026-12-03)

The owner reported that OrgAI feels slower than earlier releases. This note covers the main process and the `orgai` CLI
only. The renderer (bundle, React, CSS, animation) was measured in parallel by the UI lead (`bench:renderer`).

## Method

`npm run bench:main -- [appDir] [--reps 5] [--idle-sec 25] [--out file.json]` (`scripts/bench-main.mjs`). It drives the
built app of any checkout with that checkout's own Electron, so a release tag is measured exactly like dev:

- Token-free. The app runs on the mock adapter (`ORGAI_MOCK=1`), every launch on a new throwaway data folder under the OS
  temp folder (`ORGAI_DATA_DIR`; the CLI gets `--data-dir` and `ORGAI_CLI_DATA_DIR`). No provider is called and the user's
  data folder is never opened. Windows are hidden (`ORGAI_WINDOW_HIDDEN`), notifications off (`ORGAI_QUIET`).
- Instrumentation is `scripts/bench-main/probe.cjs`, loaded into the Electron main process with Electron's `-r` switch (the
  one Playwright uses for its loader; Playwright drops `NODE_OPTIONS`). It touches no app code: startup marks from the
  process start (`app` `ready`, first `browser-window-created`, first `ipcMain.handle` answer, first `did-finish-load`),
  every `ipcMain.handle` timed, every `webContents.send` counted with its JSON size, fs calls per phase (sync and promise,
  writes classified by file), module reads per package, timer callbacks (with call sites while idle), an event-loop delay
  histogram (`monitorEventLoopDelay`, 10 ms resolution) and CPU profiles through an in-process inspector session.
- One unmeasured warm-up launch first (the first start of a newly installed `electron.exe` was scanned by the OS: 25 s).
- Scenarios: `cold-empty` and `cold-seeded` (5 launches each); `seed` (one seeded folder per version, made by that
  version's own app through IPC: 40 mock projects, the first a small git repository, one mock run of 400 steps, then the
  run copied on disk to 481 runs in the index, 87 MB); `ipc` (15 round trips each of the calls the renderer makes most,
  measured in the renderer, plus main's handler time, memory before and after a GC); `idle` (25 s with nothing running,
  empty and seeded, after 8 s of settling); `profile` (startup CPU profile on the seeded folder); `flood` and
  `flood-seeded` (one mock work run of 600 steps, root plus two reports, text, thinking and Read / Grep tool calls, 1 ms
  between steps, on a fresh folder with one project and on the seeded one: CPU per run event, fs calls and writes per
  event, bytes per event, event-loop delay; the first repetition is profiled); `cli` (`orgai --version`,
  `orgai projects list --output-format json`).
- Results: one JSON per run (median, p95, min, max and raw values), `scripts/bench-main/summarize.mjs a.json b.json` prints
  the table below, `scripts/bench-main/callers.mjs profile.cpuprofile existsSync` prints who calls a hot frame.

Machine: Windows 11 (10.0.26300), Intel i7-13700F (24 logical CPUs), 15.8 GB, Node 22.22.3, the Electron of each
checkout. The owner's own OrgAI build, several `claude.exe` processes and Playwright MCP servers were running throughout.

Versions: v0.1.6 (2026-11-05), v0.1.8 (2026-11-17), dev before (e22b91f9), dev after (this change). Each release was a
detached checkout with its own `node_modules`, built once.

## Noise

Dev was measured twice before and twice after the fixes. "before-A" overlapped a typecheck and build of the renderer
lead (announced); it is shown only to explain the spread and is not used for comparisons. Between the clean pairs
(before-B, after-A, after-B): startup marks differ by 1 to 3 %, cold-start CPU by up to 12 %, flood CPU per event by up to
20 % on one project and 2 % on the seeded folder, IPC medians by under 1 ms (the git calls by about 5 %), idle CPU by
about 50 ms over 25 s (0.2 percentage points). A difference smaller than that is reported as noise below. Runs of mine
also overlapped the renderer lead's runs from about 03:00 to 04:05 UTC (an earlier chain); none of those numbers is used.

## Results (median [p95])

| metric | v0.1.6 | v0.1.8 | dev before (B) | dev after (A) | dev after (B) |
| --- | --- | --- | --- | --- | --- |
| cold-empty app ready, ms from spawn | 279 [295] | 1028 [1099] | 603 [620] | 271 [281] | 263 [277] |
| cold-empty first window created, ms | 458 [465] | 1228 [1332] | 787 [808] | 446 [453] | 435 [447] |
| cold-empty first IPC answered, ms | 607 [616] | 1458 [1546] | 1022 [1046] | 664 [671] | 651 [656] |
| cold-empty renderer shell drawn, ms (wall) | 677 [687] | 1590 [1679] | 1148 [1184] | 788 [795] | 776 [779] |
| cold-empty sync fs calls to 1.5 s after window | 698 | 2800 | 2810 | 764 | 764 |
| cold-empty main CPU to then, ms | 641 [688] | 1266 [1532] | 1157 [1281] | 735 [781] | 656 [969] |
| cold-empty RSS / heap, MB | 158 / 14 | 180 / 25 | 183 / 26 | 165 / 16 | 165 / 16 |
| cold-seeded app ready, ms | 279 [299] | 983 [1059] | 610 [628] | 262 [285] | 265 [273] |
| cold-seeded first IPC answered, ms | 703 [738] | 1492 [1678] | 1220 [1252] | 830 [839] | 814 [826] |
| cold-seeded renderer shell drawn, ms | 952 [1006] | 1828 [2103] | 1618 [1671] | 1198 [1217] | 1181 [1202] |
| cold-seeded sync fs calls | 1752 | 3653 | 3853 | 1807 | 1807 |
| cold-seeded main CPU, ms | 890 [1063] | 1407 [1485] | 1328 [1500] | 922 [1031] | 906 [969] |
| cold-seeded RSS / heap, MB | 163 / 19 | 195 / 34 | 203 / 44 | 172 / 22 | 173 / 22 |
| ipc projects.list (40 projects), ms | 0.9 | 0.8 | 1.0 | 1.0 | 0.9 |
| ipc runs.list, ms | 0.3 | 0.3 | 0.4 | 0.3 | 0.4 |
| ipc runs.get (165 KB record), ms | 1.6 | 1.7 | 1.9 | 1.7 | 1.7 |
| ipc runs.usageStats, ms | 0.4 | 0.5 | 0.5 | 0.4 | 0.4 |
| ipc runs.usageOverview (481 runs, 1 MB), ms | n/a | 13.3 | 13.3 | 12.0 | 12.2 |
| ipc gitInfo.summary, ms | n/a | n/a | 124.8 [160] | 118.3 [134] (before the git fix) | 115.4 [134] (before the git fix) |
| ipc gitInfo.branches, ms | n/a | n/a | 58.4 | 54.0 (before the git fix) | 55.5 (before the git fix) |
| ipc memory after GC, RSS / heap MB | 135 / 14 | 150 / 25 | 157 / 26 | 143 / 17 | 143 / 17 |
| idle empty, main CPU over 25 s, ms | 141 | 157 | 281 | 125 | 156 |
| idle seeded, main CPU over 25 s, ms | 219 | 126 | 110 | 61 | 108 |
| idle timer callbacks per s | 0.04 | 0.08 | 0.08 | 0.08 | 0.08 |
| idle fs calls over 25 s | 6 | 6 | 6 | 6 | 6 |
| flood (1 project) main CPU per run event, ms | 0.48 | 1.24 | 0.99 | 0.59 | 0.74 |
| flood fs calls per event | 3.1 | 16.2 | 16.2 | 7.0 | 7.0 |
| flood fs writes per event | 0.04 | 0.05 | 0.05 | 0.04 | 0.04 |
| flood bytes per event to the window | 543 | 553 | 560 | 560 | 560 |
| flood event-loop delay p99 / max, ms | 30 / 37 | 48 / 70 | 31 / 33 | 25 / 29 | 25 / 28 |
| flood-seeded (40 projects) CPU per event, ms | 0.48 | 3.25 | 3.42 | 1.83 | 1.80 |
| flood-seeded fs calls per event | 3.0 | 60.0 | 60.0 | 24.3 | 24.3 |
| flood-seeded event-loop delay p99 / max, ms | 20 / 24 | 53 / 57 | 53 / 68 | 36 / 47 | 36 / 39 |
| flood-seeded run time for 600 steps, ms | 8095 | 12148 | 13055 | 12585 | 12130 |
| cli `--version`, ms | 67 | 75 | 75 | 77 | 75 |
| cli `projects list`, ms | 271 | 77 | 80 | 82 | 80 |

The flood paces its steps with 1 ms timers, so its run time is mostly timer waits; CPU per event and event-loop delay are
the throughput measures. A 600-step flood sends about 2,000 `runs:event` messages (agent.upsert, transcript,
agent.partial, run.status, run.usage).

## Findings, ranked by measured size

### 1. The self-control gate re-read every protected path on disk for every tool call (fixed in part)

What the numbers say: per run event the main process spent 0.48 ms on v0.1.6 and 3.25 to 3.42 ms on v0.1.8 and dev with
40 projects (7x), and 0.48 against 1.0 to 1.24 ms with one project. fs calls per event went from 3 to 60. Event-loop delay
p99 under the flood went from 20 to 53 ms, so the window got 50 ms hitches. The profiles put 85 % of the main thread's
busy time in `existsSync` and `realpath` under `canonicalDeep` (`callers.mjs`): `controlProtectedPaths` (bootstrap's
`RuntimeContext.controlProtectedPaths`) and `referenceDirectories.ts` `realOf` / `touchOf` from `checkSelfControlDenial`.

Code cause: every adapter calls `readControlProtectedPaths` and then `checkSelfControlDenial` for every tool call of
every agent. The protected list grew from the data folder's six control entries to those plus the other product's data
folder (4cdfa43b, 2026-11-08, app separation) plus every project's team-files folder in both spellings (029013cf,
2026-11-10, "protect team approval state"), each spelled with `canonicalDeep` (an `existsSync` walk up to the nearest
existing folder, then `realpathSync.native`). The check then resolved every entry again (`realOf`), once per command
spelling (up to four for Bash), per file target and per Grep / Glob root, each with a fresh memo. On Windows each of
those is a file system round trip, so the cost grows with the number of projects and with each tool call.

Fix (no change of what is protected or how a path is compared):

- `ReferenceCheckOptions.realCache`: `checkSelfControlDenial` makes one real-path memo per call and passes it to every
  scan of that call (commit 33adcccb).
- `runtime/realPathTurn.ts` `canonicalDeepThisTurn`: `canonicalDeep` remembered for the current synchronous stretch only
  (dropped by a microtask queued when it is first filled), used by `controlProtectedPaths`, `teamFilesProtectedPaths`
  and `realOf`, so the list the adapter reads and the check right after it share one read per path. It never survives an
  I/O callback, a timer or an await begun after it was filled, so a later tool call reads the disk again and a link made
  in between is seen as before.

After: 1.8 ms per event (40 projects), 0.6 to 0.7 ms (one project), fs calls per event 24 and 7, event-loop p99 36 and
25 ms. Reviewer: approve, no Critical / High / Medium; three Lows addressed (lifetime wording, the cited note, a test
note). The coordinator's second review of 33adcccb also passed; its test Lows are addressed by
`referenceDirectories.memo.test.ts` (disk reads counted with a mocked `canonicalDeep`; gate answers through a junction,
a `$HOME` spelling, a Grep above the data folder and a Read through the link; the same five gate checks pass unchanged on
the pre-fix code, and the two read-count tests fail there).

Left (candidates): the work is still proportional to the number of projects (each team-files folder is spelled and then
its canonical spelling resolved once more by the check), so 40 projects still cost 3.7x v0.1.6 per event. Removing it
needs either a cache that outlives a tool call (a security trade the gate's reviewers have not accepted) or a cheaper
representation of "every project's team-files folder" than one entry per project (for example one prefix rule under
`<data>/projects/`), which changes what the gate matches and needs its own design and review.

### 2. The app loaded every document library at startup (fixed)

What the numbers say: `app` `ready` came 280 ms after spawn on v0.1.6, 1,028 ms on v0.1.8 and 600 ms on dev; the first
IPC answer 607, 1,458 and 1,022 ms; sync fs calls before the window settled 698, 2,800 and 2,810; RSS 158, 180 and 183 MB
and heap 14, 25 and 26 MB. The extra fs calls were module reads (`realpathSync` 1,505 and `readFileSync` 871 more than
v0.1.6) under `node_modules`.

Code cause: the main bundle imported `exceljs`, `docx`, `jszip` and `mammoth` at its top. `outputsIpc.ts` (and
`thumb.ts`) import `svgProblem` from `outputs/writers.ts`, and `writers.ts` imported `exceljs`, `markdownDoc.ts` (`docx`)
and `formats.ts` (which imports `pptxWrite.ts` (`jszip`), `diff.ts`, `readText.ts` and `thumb.ts`, all of which import
`preview.ts` (`exceljs`, `mammoth`)) statically. `outputs/service.ts` already loaded these on first use; the one static
`svgProblem` import undid that for the app (Outputs 2, between v0.1.6 and v0.1.8).

Fix: `writers.ts` loads `exceljs`, `markdownDoc` and `formats` with `import()` inside the functions that render a file.
The main bundle now imports only `@anthropic-ai/claude-agent-sdk`, `electron` and `zod` at its top, as v0.1.6 did; the
libraries are in their own chunks (`formats-*.js`, `markdownDoc-*.js`, `preview-*.js`). `outputs/lazyDocLibs.test.ts`
fails if `writers.ts` or `outputsIpc.ts` imports one of them statically again.

After: `app` `ready` 263 to 271 ms (v0.1.6: 279), first IPC 651 to 664 ms, renderer shell 776 to 788 ms (v0.1.6: 677), sync
fs calls 764, RSS 165 MB, heap 16 MB. The first produced or previewed document now pays the load (not measured; one time
per app start, off the startup path).

### 3. Opening a project waited on six git processes one after another (fixed; see "After the git fix")

What the numbers say: `gitInfo.summary` answered in 115 to 125 ms median on the seeded project (a 41-file repository)
and `gitInfo.branches` in 55 to 58 ms. Neither channel existed in v0.1.8 (UI overhaul Home), which is why the renderer
lead measured project open at 140 ms against 15 ms. Running `summary` and `runs.usageOverview` together took 116 to 128
ms, so the git call is the whole wait; `usageOverview` is 12 ms.

Code cause: `projects/gitInfo.ts` `gitSummary` ran `rev-parse`, then `for-each-ref` and `symbolic-ref HEAD`, then
`symbolic-ref origin/HEAD`, then `config extensions.worktreeConfig`, then `config --get-regexp ^filter.`, then the four
reads (status, log, unmerged branches, ahead / behind): six process round trips in sequence, each about 20 ms to start
git on Windows.

Fix: the reads that do not depend on each other start together: `origin/HEAD` and the filter-driver question start with
the branch listing, and the two `git config` reads of `hasRepoFilterDriver` run at once and are judged in the old order.
`status` still starts only after the filter-driver answer (the guard that keeps a repository's own filter program from
running), so three round trips remain. Same commands, same arguments, same environment; when `mainBranch` names a local
branch, `origin/HEAD` is now read and unused (one extra read-only git process).

After the git fix (seeded `ipc` scenario only, two runs of each build back to back, median [p95] of 15 calls):

| call | before, run 1 | before, run 2 | after, run 1 | after, run 2 |
| --- | --- | --- | --- | --- |
| gitInfo.summary, ms | 113.3 [135.5] | 117.7 [134.2] | 74.0 [102.1] | 78.2 [87.6] |
| gitInfo.branches, ms | 54.6 [66.7] | 56.5 [83.4] | 41.5 [45.0] | 41.5 [44.8] |
| summary and usageOverview together, ms | 116.8 [139.4] | 117.1 [125.4] | 77.3 [104.2] | 78.8 [88.3] |

Reviewer: approve, no Critical / High / Medium (status still starts only after the filter-driver answer; `run()` never
rejects; nothing starts before `open()`; same returned data). Lows: up to five git processes per call now run at once
(cap projects in flight if Home ever fans out); processes started before an (unreachable) exception run to their timeout.
The worktree-config path it suggested pinning is already covered (`gitInfo.test.ts` "skips status for
extensions.worktreeConfig alone"). A pre-existing note, not introduced here: on Windows an `include.path` to a UNC share
would make any of these git calls touch that share. Remaining wait: three git round trips (about 75 ms) against v0.1.8's
15 ms Home, which asked for no git facts; caching the summary across opens would need an invalidation rule and is left.

### Measured and left

- `runs.usageOverview` (Home and Usage): 12 to 13 ms and a 1 MB answer over 481 runs, the same as v0.1.8. Not a
  regression; a smaller answer would need a contract change (renderer lead's call).
- Startup IPC the renderer asks for (renderer side, reported to the coordinator, not changed here): `usage:refresh` at
  startup answers after 1.7 s (it probes the providers' plan usage; v0.1.8 did not call it at startup), `auth:status`
  0.2 s (spawns the Claude CLI), `teamFiles:listAttention` 0.15 s, and one call per project each of
  `maintenance:listWorktrees` (40 calls, 35 to 50 ms in total), `capabilities:lastReview` (40) and `todos:list` (41). All
  are asynchronous in main; they delay what the renderer draws, not main's other work.
- Idle: 0.08 timer callbacks per second (one `setTimeout` chain in the bundle), 6 fs calls in 25 s (one catalog refresh
  writing `models.json` and `settings.json`), 0.2 to 0.6 % of one core: no idle polling, watchers or heartbeats appeared
  since v0.1.6. Within noise.
- Persistence per event: 0.04 to 0.05 fs writes per run event in every version (the record save is throttled, the index
  is rewritten on status changes): no regression. No lock files were written during a desktop run (the desktop app uses
  the solo store sync; the CLI's shared-store write lock was not exercised by this bench).
- Bytes per run event to the window: 543 (v0.1.6) to 560 bytes; no whole records or transcripts are pushed per event.
- `runs.get` of a 165 KB record: 1.7 to 1.9 ms in every version.
- CLI cold start: `--version` 67 to 77 ms in every version (within noise between v0.1.8 and dev); `projects list` is 3x
  faster than v0.1.6.

## Checks run

`npm run typecheck` clean; `npm run build` clean; `npm test` 16,705 passed, 6 failed, 207 skipped: the 6 failures are
`symlinkSync` EPERM (this machine cannot create file symlinks without privilege) in `cli/images.test.ts`,
`cli/commands/exec.test.ts`, `runtime/claudeSplit.test.ts` (2) and `runtime/contextPack.test.ts` (2), and the same 6 fail
the same way on the pre-fix tree (e22b91f9). e2e on the fixed build: `runs.mjs`, `cli-readonly.mjs`, `outputs.mjs` and
`outputs-slides.mjs` (the document libraries now load on first use) all passed.

## Unverified

- Real providers: the gate's cost per tool call is measured through the mock adapter, which calls the gate the way the
  Claude and Codex adapters do (one protected-path read, then one check, per tool call); live Claude and Codex runs were
  not measured.
- macOS and Linux: only Windows was measured. `realpathSync.native` and process start costs differ there; the shape of
  findings 1 and 3 should hold, their size is unknown.
- The CLI's shared-store locks (several `orgai` sessions) and `orgai exec` were not benchmarked.
- The first document produced or previewed after startup now loads its library then; that one-time cost was not measured.
- Renderer-side effects of these fixes on what the user sees (time to Home, to a drawn project) belong to the UI lead's
  measurements.
