# CLI and host

Waves 0-7: host ownership, dispatcher, socket server, self-control gate, exec, TUI, packaged and standalone CLI, vault, shutdown and handoff, repository lock. Moved out of CLAUDE.md on 2026-11-07; see CLAUDE.md for the index.

- Sessions (docs/design/cli-sessions.md, 2026-11-22): any number of `orgai` processes share one CLI data folder and
  its projects (several terminals can work in one project; "Sharing a project" below). This replaces "one `orgai`
  per CLI data folder"; lines below that say a second `orgai` is refused or
  that read-only commands print a "saved snapshot" note now hold only beside an `orgai` that owns the folder alone (an
  older version, or a host started with `listen: true`). Each fact says how it was checked; only macOS was run.
  - A session is one host process. It holds `<data>/run/sessions/<id>.lock` for its life (a kernel lock through
    SQLite's `BEGIN EXCLUSIVE` on an empty file, `store/shared/syncLock.ts` over `osLock.ts`) and writes `<id>.json`
    (pid, cwd, command, open projects). Alive means the lock is held: never a pid, a start time or an age. A held
    lock is pinned in a module-level set: a handle that became unreachable was collected and its finalizer closed the
    connection, silently freeing the lock (found by a test child; `syncLock.test.ts` "a lock outlives its handle"
    fails without the pin). `node:sqlite` loads on first use (`sqliteLoader.ts`); on Node 22.22.3 the load prints an
    ExperimentalWarning, which is dropped for that one load (checked on 22.22.3 and 26.0.0).
  - Shared files: every store that keeps a JSON file in memory goes through `store/shared/storeSync.ts`. `write`
    takes the data folder's one write lock (`sessions/write.lock`, blocking, 15 s budget, held only in synchronous
    code), re-reads the file if its stamp (size, mtime ns, inode) changed, runs the change and records the new stamp;
    `refresh` before a read is one `stat` (about 1 microsecond, measured), so there is no staleness window (a 50 ms
    throttle was tried and removed: a host test read a neighbour's save too late). `SOLO` (the desktop app, tests) does
    none of it. Stores converted: runs, projects, settings, vault, skill / MCP library, connector presets, org templates,
    retained run projects, models and price caches, the outputs index; the skill library's folder changes run under the
    lock. A re-read that cannot parse keeps memory and never writes an emptied copy. Checked by `runsShared.test.ts`,
    `sharedStores.test.ts` (two sessions in one process), two real processes x 100 runs, and the unchanged store suites
    (798 tests) for the `SOLO` path. A re-read of a changed file (and the first load) also runs under the write lock
    (waiting at most `READ_LOCK_WAIT_MS`, 2 s, then reading unprotected): on Windows a rename over a file another process
    has open for a read fails with EPERM (a looping reader made 69 % of renames fail, measured), and the unlocked
    re-reads were what made `sameProject.test.ts` fail intermittently, on `origin/dev` too (`storeSyncReads.test.ts`).
    Plain reads outside `refresh` (list calls over notes, graph, templates) can still collide; see
    `docs/design/ui-overhaul/impl-runtime.md` "With several sessions on one data folder".
  - Runs: `runs.json` gained `owners` (run id to session id, open runs only; an older `orgai` and the app ignore and
    drop it). A run whose owner's lock is held keeps its status elsewhere and `RunStore.upsert` / `moveToProject` refuse
    it (`RunBusyError`); otherwise an open run is normalized as crashed on read, and a read re-checks the owners every
    second so a host's death shows without a write. An open run of a stored project opens the project in `upsert`. `list` / `get` / `all` / `getRecord` mark a run another
    session hosts with `liveElsewhere` (pid, cwd, command; added on read, never stored).
    `RunManager.continueRun` refuses a conversation with a member hosted elsewhere (`assertHostedHere`; inert alone).
    A live record reaches disk every 1.5 s, so another session reads it that much behind.
  - Projects: open in any number of sessions (`project-<sha256 prefix>.lock` held SHARED, `syncLock.ts`
    `trySyncSharedLock`: a read transaction on the empty file); held alone (the same lock, exclusive) only to remove a
    project or move it to another folder, which succeeds only when nobody else has it open (`sessions.ts`
    `openProject` / `exclusiveProject` / `othersIn`). `host/sessionGuard.ts` runs before every mutating RPC: every
    short string in the arguments that is a stored project id or a run id counts (no per-channel table); a run hosted
    elsewhere throws `RunBusyError`; the projects named are opened; `projects:remove`, `maintenance:uninstallRepo`, and a
    `projects:save` that changes the path, hold the project alone until the request is done (the guard returns the
    release, the dispatcher calls it in `finally`) or throw `ProjectBusyError`; one session at a time tries for a
    project alone (`alone-turn.lock`), and a session's exclusive holds are released when it ends;
    `maintenance:integrateWorktree` / `discardWorktree` throw `WorktreesBusyError` while another session hosts a work
    run that is working in the project (`RunStore.workingElsewhereIn`: starting, running or stopping, or idle with a worktree
    still active, merging or under review in its saved record, `hasWorktreeAtWork`). All three are
    `session_busy` on the wire and exit 6 in the CLI (`manage.ts` `hostError`, `exec.ts` `hostFailure`). Checked by
    `sessions.test.ts` (also across processes), `sessionGuard.test.ts`, `inprocHost.test.ts` (two hosts in one project
    over RPC), `cli.int.test.ts`, e2e.
  - Sharing a project (the second change of 2026-11-22). Rule: a project's own file is read, changed and rewritten
    as ONE step under the write lock. Three shapes: a locked wrapper around a module function (the work is in its
    `...Unlocked` half: `store/knowledge.ts`, `store/projectData.ts` notes and engagement document,
    `runtime/permissionRules.ts` through `lockedForProcess`, `store/staffingProfile.ts`);
    `TeamFilesService.oneChange` around `check`, `beforeSave`, `approve`, `reject`, `undo`, `enable`, `markRemoved`,
    `createFromFolder`, `adopted` (its status cache key also carries `TeamFilesStore.stamp` when shared);
    `oneChangePerCall(dataDir, service, { except })` in `bootstrap.ts` for McpService, SkillService,
    SkillEvaluationService, the outputs service, SetupService and CapabilityService (a Proxy: each call under the
    lock; `except` names in-memory counters the activity tracker polls; a call that returns a promise holds the lock
    for its synchronous start only, so code that awaits and then saves must save onto the stored project, not its
    old copy: `SetupService.prepare`, `maintenance.uninstallRepo`; the outputs service's `ensureV1`, `commitVersion`
    and `markAnswered` take the lock themselves; `SetupService.retroEvolveContext` awaits once before calling its
    read-only evolve hook so the hook's synchronous run-record reads run outside the lock; naming it in `except` would
    do the same but lives in `bootstrap.ts`). Not covered, last writer wins: a team review file. Work across awaits takes `store/shared/namedLock.ts` `withNamedLock` (`work-<hash>.lock`, 60 s wait,
    then `SessionBusyError`): the evolve service's `serial`, the outputs service's `queued`. With `SOLO` (desktop,
    most tests) every one of these is a plain call. A NEW project-scoped writer must use one of the three shapes and
    be labelled `PROJECT_LOCKED` in `writePathInventory.allowlist.ts`. Checked by `store/sameProject.test.ts` (two real
    processes, phase barriers so both hit one file at the same moment: 4 x 60 writes each, all 480 kept; with one
    lock removed 34 to 57 of 120 were lost).
  - Project record: `ProjectStore.save` / `saveFromRenderer` run as one `change`, on `rebased(project)`: when the
    caller's `updatedAt` is older than the stored one and this process still remembers that version (`versions`, the
    last 8 per project, shared folder only), the save is `mergeProject(base, mine, theirs)` (`store/projectMerge.ts`:
    whole fields, lists with ids per item); an unknown base is stored as it is. `nextUpdatedAt` keeps two saves of one
    project from sharing an `updatedAt` (shared only). Checked by `projectMerge.test.ts`, `sameProject.test.ts`.
  - Worktrees: `RuntimeContext.otherRunsLive()` (RunManager: another work run of the project that is working, in this
    process or by `RunStore.workingElsewhereIn`; an idle run counts only while `hasWorktreeAtWork`) makes `WorktreeIntegrator.reconcileLeftovers` skip (nothing committed or announced)
    and `integratePending` refuse a branch this run does not track. This also covers two runs of one project in the
    desktop app. Checked by `integration.test.ts`.
  - Terminal UI: `TuiState.othersHere` (the status bar shows "Name (2 terminals)"), kept current by
    `session.ts` `watchElsewhere` every `TUI_WATCH_ELSEWHERE_MS` (1500): it also re-reads the run list and, for a
    followed run with `liveElsewhere`, its record. `pickDefault` never opens such a run, and send / interrupt / stop / model and mode
    changes on one are refused in the session before any request (`ownActiveId`); `statusSummary.liveRuns` leaves
    such runs out (the quit prompt counts this terminal's runs). Checked by `session.test.ts`
    and `e2e/cli-parallel.mjs` (two terminal UIs in one project).
  - Not built, on purpose: answering or steering a run from another terminal, and one shared host process. Both
    need one process to trust another with approvals (docs/design/cli-sessions.md "Considered and not built").
  - Ownership (`ownership.ts` `sessions` option, CLI only, `listen: false` only): a live incumbent whose daemon.json
    says `sessions: true` is joined (no daemon.json written, `advertised` false); `register` runs under the startup
    mutex (sweep dead sessions, then register), so starts are serialized and a starting `orgai` waits up to 15 s for
    one holding the mutex (`wait: 'wait'`, 25 ms polls). At release the advertised session rewrites daemon.json to name
    the oldest other session (`successor`); after a crash a survivor's 2 s timer takes it over (`adopt`). So an older
    `orgai`, which reads only daemon.json, always sees one live host and refuses. Gap: up to 2 s after a crash of the
    advertised session an older `orgai` could take the folder. Checked by `inprocHostRace.test.ts` (three real-process
    cases) and e2e; no older binary was run against this build.
  - The boot housekeeping (runs of removed projects, prune, orphan records, scratch folders) runs only when the session
    is alone, inside the startup mutex (`tryUnderStartupMutex`); `bootOrgAIHost` gets `deferHousekeeping` and returns
    `housekeep()`. The temp folder sweep of stale skill folders is asynchronous and skipped by management commands
    (`tempSweep: false`). The retention prune at every run end (`RunManager`, `store.prune`) still runs in every
    session: under the write lock, on the newest index, ended runs only.
  - Review (2026-11-22, one independent read-only pass; both external reviewers were out of quota): it found that
    `ConnectionService` built the proxy list before the lock (fixed: `SettingsStore.setProxies` takes an updater),
    that the docs called the run-end prune alone-only (corrected), and that another session's folder name reached
    refusals unsanitized (fixed in `parseSessionRecord`). Its settings-merge finding does not apply to the CLI: `orgai
    settings set` and the TUI send one key, merged in the host onto the stored settings.
  - Vault: every commit under the write lock; a value change re-reads first; a creation re-checks under the lock and
    fails clean if another session created one meanwhile (the retry opens it); a vault another session created is
    opened in the background; `secrets init` / `reset` are refused while another session runs. Checked with the fake
    custodian (`sharedStores.test.ts`); no real key store.
  - Read-only commands: `ReadOnlySnapshot.sessions` and `soleOwner`. `status` lists sessions (text and JSON
    `sessions`); `ownerSnapshot` returns the files only for a sole owner, so `usage show`, `secrets status` and
    doctor's connection checks start their own host beside sessions. TUI `/sessions` lists the others.
  - Startup: `ownership.ts` no longer reads the runtime base (the temp folder) unless this data folder's socket path
    needs it; with the skill sweep off the start path that removed two temp folder reads per start. `compileCache.ts`
    enables V8's compile cache in `<data>/run/compile-cache/<version>` before the host and TUI chunks load; never for hostless
    commands, never against `NODE_COMPILE_CACHE`. Measured before (d10dea58) and after on the built CLI, median of 11:
    `settings list` 335 ms to 206 ms with 80,000 entries in the temp folder, 236 ms to 204 ms with a clean one; hostless
    commands unchanged (64 ms). `launchTui` starts the host while the TUI chunk
    loads. TUI streaming: partial text moved out of `TuiRun` into `TuiState.partials`, so a delta no longer replaces
    `state.runs` and recomputes every selector (1.9 ms to 0.05 ms per delta on a 5,000 entry transcript, reducer plus
    selectors, no React; `streamPerf.test.ts`).
  - Not built: two sessions in one project; following another session's run live; an automatic `/sessions` refresh.
    The phase 1 modules of `parallel-sessions.md` that nothing called (`lockOrder`, `sharedJsonFile`, `journal`,
    `atomicWrite`, `paths`, `hostRegistry`, `consumers`, `startTokens`, `chainClaim`, `sessionBinding`) were removed on
    2026-11-22 (checked: each was imported only by the others and by its own tests; typecheck and the unit suite pass
    without them). `osLock.ts` stays: `syncLock.ts` uses its lock file checks, busy tests and probe; its asynchronous
    API has no caller but its tests.
- CLI & host: THE MODEL (docs/design/cli-standalone-default.md, status "implemented on feat/cli-standalone-default", 2026-11-08). The `orgai` CLI (npm package `orgai-cli`) and the OrgAI desktop app share NOTHING, like Claude Code and Claude Desktop: separate data folders (app `<userData>/data`, override `ORGAI_DATA_DIR`; CLI `orgai-cli`, override `--data-dir` / `ORGAI_CLI_DATA_DIR`; `ORGAI_DATA_DIR` is ignored by the CLI; product markers in each folder), separate vaults and key custody (desktop `OrgAI Vault` / `ORGAI_VAULT_*`; CLI `OrgAI CLI Vault` / `ORGAI_CLI_VAULT_*`), approvals, libraries and Codex logins. The app has no socket server, no `--headless-host`, no handoff and no Terminal access setting, and its package does not contain the CLI; it offers an Install row (App settings > Terminal) that runs `npm install -g orgai-cli`. `orgai` runs in-process; no run lives behind the scenes. The sections below are partly HISTORY (cli-spec.md and cli-standalone.md are superseded where they differ); the spec's section 6 lists the corpus exclusions.
  - Waves 0-5 landed the socket protocol, the in-process host, the self-control gate, the read-only `orgai` CLI, headless exec, the terminal UI and the management commands; see cli-spec.md "Implementation status" for deviations and what is unverified.
  - Wave 7 (standalone `orgai`; docs/design/cli-standalone.md; merged to dev via PR #24, 2026-11-07; its Node host, daemon and handoff parts are removed). Verified on macOS by unit tests, in-process integration tests and a few e2e scripts; nothing ran on Windows or Linux, against a real OS key store, the real npm registry or a packaged build (see Unverified at the end of this bullet).
  - Package and channel: npm package `orgai-cli` (bin `orgai`; owner decision D1 2026-11-06, npm refused `orgai`), built by
    `scripts/build-npm-package.mjs` (`--dry-run`, `--shrinkwrap` (default: none); pure parts in `scripts/lib/npmPackage.mjs`) into
    `release/npm/package` + `orgai-<v>.tgz` from `out/cli` plus `out/cli/install.json` (`{ channel: 'npm'|'app'|'archive',
    version, commit }`, written by `scripts/write-install-info.mjs` for the npm package and tests only; `npm run pack` writes none
    (cli-standalone-default.md 5.2), `withInstallInfoCleanup` is now used only by its test; absent = 'dev'; a file that is present but invalid
    reads as 'dev' with `source: 'invalid'` and is never treated as a checkout; `src/cli/installInfo.ts`, `--version` and
    doctor print it). Dependencies are pinned exactly; `engines.node` is `>=22.19.0 <23 || >=24.5.0` (from the typings and
    memory of the Node changelog, UNVERIFIED); no lifecycle scripts in our package, and `scripts/npm-install-scripts-allowlist.json`
    lists the install scripts verify-npm tolerates in the tree. Owner decision D10 (2026-11-06, to revisit):
    `NPM_SHRINKWRAP=none` in release.yml and ci.yml (no `npm-shrinkwrap.json`); with npm 11.12.1 a honoured shrinkwrap
    installed every platform's Claude runtime (about 2 GB, which makes verify-npm step 1 fail), `none` installs about 300 MB. `full` stays behind that one setting
    and CI always dry-runs the full derivation. release.yml: `npm-package` -> `verify-npm` (macos-15, windows-latest,
    ubuntu-latest x Node at the engines floor and 24; `scripts/verify-npm.mjs` implements spec 3.4 steps 1-7: step 1b
    `--ignore-scripts` is skipped after a failed step 1; step 6 is the vault flow with a key file and a local fake LiteLLM
    proxy, run on the built bundle by `cli/vaultCli.int.test.ts`) -> `publish-npm` (needs meta, build, npm-package and
    verify-npm; environment `npm-publish`, OIDC with `--provenance`, `--tag next` for prereleases, sha256-compares the
    verified tarball, refuses unless the environment variable `NPM_PUBLISH_ENABLED` is 'true'). Release checklist: in
    Settings > Environments > npm-publish add required reviewers, limit deployment branches and tags to the tag pattern `v*` (publish runs on a tag ref; the meta job already checks the commit is on main), set
    `NPM_PUBLISH_ENABLED=true` there (never at repository or organisation level); add the `NPM_TOKEN` secret for the first
    publish (D2 fallback). release.yml has three desktop build jobs on two OSes (Windows x64, macOS arm64, macOS x64) and
    no Linux leg: Linux is covered only by verify-npm. The app no longer contains the CLI (standalone spec 5.2); `pack:verify` has no CLI-driven checks.
  - Model (docs/design/cli-standalone-default.md, implemented 2026-11-08): see the first bullet. `orgai` always runs its host in-process (`src/cli/inprocHost.ts`, ownership in `src/main/host/ownership.ts`, one `orgai` per CLI data folder, a second one is refused with exit 6; read-only commands read files beside an owner, `src/cli/client/readOnlyStore.ts`). There is no `--host`, daemon, Node or headless host, no `orgai app`, `terminal-access`, `watch`, `inbox`, `decide` or `attach`, and no launcher or shared host. Cards are answered inside the owning TUI. `ORGAI_SECRET_*` / `--secret-env` rules follow spec 4.1 (Round 6 item 8); `ORGAI_SECRET_*` names are refused as `--from-env` / `--client-secret-from-env` sources (exit 2).
  - Mid-run org changes in the terminal (2026-11-23). They were desktop only by owner decision (fourth review of the
    live roster, 2026-11-18) because the TUI decided org chart cards without a diff against runBaseline; the note here
    said what turning it on needs: "a TUI org chart diff against runBaseline with every field that can move, then the
    option in the inproc bootstrap". Both are done. The card (`src/cli/tui/orgChartCard.ts`, used by `decisions.ts`)
    renders the desktop's own diff (`src/shared/view/orgDiff.ts` `diffOrgChart` over `orgDiffBase`). A card that changes
    this live run (`orgChartAppliesNow`: effect 'now' / 'after-turn' and a runBaseline) shows, in its scrollable
    compact body, the `from -> to` of every changed field and, for an added role, its model, tools, tier, effort,
    connection, staffing, skills, spawn rights, responsibilities and prompt (PR 68 review H1). `y` is refused with a
    one-line reason until that body was scrolled to its end or `v` opened the full view, the mechanism the permission
    cards use (`readAll`); a body or full view cut at 64 KB never unlocks `y` (decline it). Then Approve is a two-step
    key: "Change this run's team now (1 added, 1 changed)?". A card that applies from the next run keeps the short
    preview. Checked by `DecisionTray.orgGate.test.tsx` and `decisions.test.ts`; e2e section j is not runnable on
    Windows (no pty). bootstrap.ts sets `liveRosterCards` for hostKind 'inproc' as well: the TUI tray is the only approving
    path there (exec's policy declines, fails or waits; no other process reaches a card). A `run.roster` event shows
    as one status notice (`rosterNotice`). A card without a runBaseline (setup, /evolve, a single-assistant run) is
    compared with the saved team and applies from the next run as before. Checked by orgChartCard.test.ts,
    decisions.test.ts, runRoster.test.ts and e2e `cli-tui.mjs` section j (the mock's `[mock:org-change]`: the new
    role joins the run and takes work); no live provider.
  - PR 49 (in-memory dispatch, lazy loading, run choices, exec flags; review fixes 2026-11-12). Each item says how it was checked; nothing here was run against a live provider, and no e2e beyond the area scripts listed in the PR 49 fix report.
    - `orgai exec -q` / `--quiet`: stdout carries only the sanitized final answer, logs go nowhere or to stderr, JSON output is unchanged (exec.test.ts "--quiet ..." cases).
    - `--output-last-message <file>`: the final answer is written to a temporary file and renamed over the destination (relative to the cwd), never through a link; a failed write fails the command (exec.test.ts; the link case needs symlink privilege and fails with EPERM on a Windows account without it, a test-environment limit).
    - `exec --model <tier|id>` / `--effort`: resolved against the project connection's catalog and sent as `runs:start` choices, which the host accepts from `inproc` only with `configure` (exec.test.ts tier cases, dispatcherRunChoice.test.ts). `--continue` / `-c` continues the newest continuable work run headless and refuses new-run choices (exec.test.ts, `newestContinuable` in runChains).
    - Piped stdin beside a prompt argument is fenced between two random `STDIN-<hex>` lines labelled as data (`fencePiped`; exec.test.ts checks a `</stdin>` inside the input cannot close the fence and that a colliding tag is re-rolled).
    - TUI `/mode`: shows or changes the permission mode; widening a followed live run asks first (`confirm`), narrowing and staging do not. Shift+Tab on the composer chooses a waiting decision; with none it steps a live run's mode narrower only (auto, acceptEdits, default, plan, no wrap; at plan it says to use /mode) or cycles the next run's staged mode (default, acceptEdits, plan; `auto` only through /mode); a Shift+Tab within 750 ms of the tray emptying is ignored (App.shell.test.tsx, runControls.test.ts, workstreamC.controls.test.ts; ink-testing-library with a fake session, no real terminal).
    - TUI `/copy` copies the last assistant message or its code block (OSC 52 plus the platform tool, `clipboard.ts`); `/save-project` turns an ended Chat (quick) run into a project and follows it; Ctrl+G edits the draft in `$VISUAL` / `$EDITOR` through a private temp file it removes afterwards (workstreamC.controls.test.ts; no real clipboard or editor was driven).
    - Team files at create / init: there is no terminal flag to adopt a folder's `.orgai` team. `orgai projects create` / `init` never send a digest, print that the changes stay pending (`orgai team files status`), and the host refuses `projects:create` with `teamFiles.digest` from `inproc` and socket clients (projects.test.ts, dispatcherTeamFiles.test.ts). An `--adopt-team-files` flag in the contributed PR was removed in review (cli-parity 3.4 / 7).
    - A plain TUI continue passes `{ desktop: true }`, not `allowWidening`: stored exec overrides re-clamp to the current project. A continue with its own overrides (a staged `/goal`) keeps `allowWidening` for those fields only: `continuedOverrides` drops carried keys that would widen the project now, except on `resume --exec` and the automatic resume (runManager.startChoice.test.ts "re-clamps", runManagerExec.test.ts, dispatcherRunChoice.test.ts; fake adapters).
    - `/mode` compares a widening with the run's own mode as well as the mode in force, so a session-only accept-edits grant is not saved as the run's mode without the question; Shift+Tab steps from the run's own mode; an ignored Shift+Tab says so (App.shell.test.tsx).
    - Crash recovery without a socket: the `listen: false` host binds a liveness-only endpoint (`livenessProbe` in daemon.json); an unconfirmed pid with a dead endpoint is reclaimed, and exit 6 names the run folder to delete when nothing runs (ownership.test.ts, inprocHost.test.ts on Windows with a real named pipe; the posix socket path and the posix shutdown integration suites did not run, and no real crash plus pid reuse was staged). `memoryStreamPair` defaults to a 1 MiB high-water mark; a 5 MiB frame still crosses intact (inprocHost.test.ts).
  - Shutdown (`src/main/host/shutdown.ts` `ShutdownCoordinator`; handoff is gone with the app's host): every exit path (desktop Quit through `desktopQuit.ts` `beforeQuitHandler`, the last window on Windows / Linux, `installShutdownSignals`, the `orgai` in-process cleanup, `host.stop` from the TUI) runs drain (state 'draining', mutations refused `host_draining`, quiesce, `RunManager.stopAll({ reason: 'quit' })` for at most 3 s then `markQuit`), `settleWriters`, `ownership.release()`, exit. At `SHUTDOWN_HARD_LIMIT_MS` (60 s) `killHostDescendants` terminates what is left (POSIX `ps`, Windows CIM; the coordinator's own helpers are never targets). `HostDispatcher.invoke` leases every mutating channel (`mcp:authorize` leases only its final commit, `COMMIT_LEASED_CHANNELS`) and ipc.ts wraps every mutating desktop-only channel the same way (`ipcLeases.test.ts`); quiesce aborts OAuth flows, repository clones, Team assistant / evaluation model calls and `draft:orgChart`. Unit tests and real owner-process integration tests (`shutdown.int`, `inprocShutdown.int`) on macOS; a real Electron quit is not driven.
  - Vault (`src/main/store/`: `secrets.ts` `SecretStore`, `vaultTypes.ts`, `vaultCrypto.ts`, `vaultFile.ts`, `vaultMetadata.ts`,
    `reconcile.ts`, `durableFs.ts`, `unavailableCustodian.ts`, tests `vaultStore.fixture.ts`): `<data>/vault.json`
    (`orgai.vault/1`, AES-256-GCM, one data key per folder, AAD binds format, vault id and key; `check` record; tombstones;
    `legacy` baseline; `legacyRetired`) is written by every host kind; the app keeps `secrets.json` (safeStorage) in step during
    the dual-write window and reconciles it by the spec 5.5 rules (an older app keeps working; disappearances are soft
    deletes; retirement is NOT built, `legacyRetired` is only read). States absent / open / locked / missing-key / key-mismatch /
    corrupt; an unreadable `vault.json` follows the corrupt rules but reports 'locked' with the I/O reason, an unreadable
    `secrets.json` refuses value writes on every host. `openSecretStore` runs after `acquireHostOwnership` and before
    `bootOrgAIHost` and uses the real custodians by default (`createCustodianFactory`); the desktop under `ORGAI_MOCK=1` passes
    `unavailableCustodianFactory` so e2e never writes an OS key item, and the unit runner sets `ORGAI_VAULT_NO_OS_KEYSTORE=1`
    and `ORGAI_CLI_VAULT_NO_OS_KEYSTORE=1` (vitest.config.ts; the CLI uses only the `ORGAI_CLI_VAULT_*` family, so e2e uses `ORGAI_CLI_VAULT_KEY_FILE`; each product reads the other's key file variable only to refuse a key file equal to it, `keyFilePathProblem`); tests must inject a fake custodian or a key file in a temp folder, never the OS schemes. the in-process CLI
    host creates the vault lazily in `prepareWrite()` (single-flight); `HostDispatcher.invokeRpc` awaits it when the channel's
    `storesSecret` predicate (`host/storesSecret.ts`) is true; `set()` with a value on an absent vault throws `VaultNotReady` (a
    bug trap). `set(key, null|'')` and `clear(key)` are explicit clears and throw the store's sentence when refused (corrupt,
    recovery pending, `secretClearFailedMessage`, `notDurable`); `delete()` / `deletePrefix()` are removals that never throw
    and leave keys they cannot handle (counted orphaned); `connectors:setToken` null, `connections:logout('litellm')` and `revokeAuth` call `clear()`
    (a failed save throws and the record is not changed, integration review). Approved MCP proposals use one slot rule (`mcp/proposalSecrets.ts`
    `proposalTypedSlots`); secrets are stored before any record changes (`storeFirst`, `commitOAuth`) and rolled back with
    `status()` priors (a key unreadable before keeps the new value, warning logged); `ProposalSecretsNotSaved` keeps the card open. Integration review fixes: on the Claude adapter secret MCP env values, secret headers and the OAuth bearer leave the `claude` child's argv
    (placeholders in `--mcp-config`, real values in `options.env`; `setMcpServers` keeps real values as a control message); host git, the desktop clone's git and gh (`gitEnv` / `ghEnv`) and doctor's `git --version` (`scrubControlEnv` on every git spawn)
    no longer inherits `ORGAI_SECRET_*` / `ORGAI_VAULT_*` / `ORGAI_CLI_VAULT_*`; the mock inproc host never uses an OS key store without a key file (e2e
    `cliLib` names a throwaway one); an inproc host has no idle exit.
    `secrets:reset` refuses while a predicate-prepared write, a sign-in or a refresh is in flight (`setResetBusyCheck`).
    Failures repeat in the log at most once per `VAULT_REPEAT_LOG_MS` (24 h). `SecretsStatusResult.readError` carries the
    I/O sentence. ConnectionService says "The LiteLLM API key cannot be read here: <reason>." for an unreadable key. Channels
    `secrets:status` (read), `secrets:init`, `secrets:reset`, `secrets:undelete`, `secrets:confirmDelete` (configure); CLI
    `orgai secrets status [--probe] | init [--key-file <path> [--import]] | reset --yes | undelete <key>` (no value ever
    printed; no `confirm-delete` command, the app notice is not built so removed secrets are listed by doctor / status),
    `connections set-secret`, `mcp set-secret` and `mcp authorize` work on the in-process host. Unit tests with fault
    injection at every write boundary, `secretChannelsReal` (real store + key-file custodian), `vaultCli.int`, `doctorVault.int`.
  - Custodians (`src/main/store/custodians/`, child processes only, absolute binaries, `shell: false`, tmpdir cwd, 10 s timeout,
    per-scheme environment allowlist, values on stdin / stdout): keychain (`/usr/bin/security -i -q`, service "OrgAI
    Vault" for the desktop and "OrgAI CLI Vault" for the CLI (Secret Service attributes `service orgai-cli` for the CLI), chosen by the `openSecretStore` `product` option; exit codes are classified before wording, and with exit 0 only a `security: ` error line's message counts),
    dpapi-user (PowerShell `ProtectedData`, entropy `orgai.vault/1:<vaultId>`, Constrained Language Mode = denied),
    secret-service (`secret-tool`, needs a session bus), key-file (opt-in through `ORGAI_VAULT_KEY_FILE` (desktop) / `ORGAI_CLI_VAULT_KEY_FILE` (CLI) or `secrets init
    --key-file`; never inside the user-data folder; created `O_EXCL|O_NOFOLLOW` 0600; Windows protected DACL through `icacls`;
    macOS `ls -le` ACL check refuses allow entries, gap: it reads the path, not the descriptor). Create reads the key back and
    removes the item on a failed or different read-back. `CustodianFactoryOptions.currentCustody` is read per call;
    `CustodianCreated.keyFile` is the canonical path. `childEnv.ts` scrubs both `ORGAI_VAULT_*` and `ORGAI_CLI_VAULT_*` from Claude, Codex and MCP children.
    The gate also denies `/proc/<pid>/environ` words and `ps` environment flags (a script reading another process's environment still gets `ORGAI_SECRET_*`). Threat model: same-user processes (agents included) can reach the key on all platforms; on macOS this weakens safeStorage's
    app-only item (D4 accepted). Fakes and fixtures only: `scripts/probe-custodian.mjs` (creates, reopens in a fresh process and
    deletes one item under a throwaway id) exists and has NOT been run (needs the owner's consent).
  - Refusal wording (2026-12-03; matching unchanged): agents kept trying `orgai` and the owner saw the refusals as failures,
    so only the texts changed. `checkSelfControlDenial` returns `SELF_CONTROL_CLI_DENIAL_MESSAGE` when `cliScan` says `runs`
    (this includes custodian, vault-variable and ELECTRON_RUN_AS_NODE hits, which `cliScan` reports the same way): agents cannot
    run the orgai command in any form, it is not a permission (no `request_permission_rules`, no retry, no other route), use the
    OrgAI tools already held, and to test the CLI in its repository run its test scripts. Every other hard denial keeps
    `SELF_CONTROL_DENIAL_MESSAGE` plus "not a permission that can be requested; do not retry it or work around it".
    `SELF_CONTROL_UNCHECKED_MESSAGE` is as before. `prompts.ts` `selfControlText()` (two sentences) follows
    `permissionRequestText()` in work and Chat/single role prompts (never setup runs), and `permissionRequestText()` now
    says that in auto mode OrgAI may put a blocked call to the user and report the outcome in a harness message (wait, do not
    ask twice) and that refusals marked as not requestable are final. Checked by `selfControlGate.test.ts` ("refusal wording",
    and every CLI assertion now expects the CLI text), `claudeSelfControl.test.ts`, `mockSelfControl.test.ts` and
    `prompts.test.ts`; no live model run, so whether agents stop trying is unverified.
  - Self-control gate additions (`selfControlGate.ts`, `referenceDirectories.ts`): package runners naming `orgai-cli` / `orgai` /
    `@orgai/cli` (with `--package=`, `-p`, `npm:`, `@version`, and globs keeping 3 of the letters of "orgaicli" in order); reads of
    `<data>/vault.json*` / `secrets.json*`, the key file and any `ORGAI_VAULT_*` / `ORGAI_CLI_VAULT_*` word; `security` read as getopt does
    (`--`, `-pX`, `-p X`) and unwrapped through `launchctl asuser|bsexec` and `script`; `secret-tool`, D-Bus tools naming
    `org.freedesktop.secrets`, PowerShell `ProtectedData` / `CryptUnprotect` / `DataProtector` / a standalone `Unprotect`; the names "OrgAI Vault" and "OrgAI CLI Vault" only after `security`, `keyring`,
    `kwallet-query`, `kwalletcli`, `kwallet5-query`, `kwallet6-query` (a plain `grep -rn 'OrgAI Vault' src` passes; code runners
    still deny it anywhere); bracket globs that can match only one letter
    count as that letter (`globKeptLetters`); `localDrivePathOf` maps `\\?\C:\`, `\\.\C:\`, `//?/C:/`, `\\localhost\c$` to the
    drive path in definite (self-control) mode on win32 only (reference mode still treats every UNC word as touching). They are text
    checks, a speed bump, not a boundary. The scan-cost test checks linearity (best of 3, 2n under 3x n plus 100 ms), not a wall clock.
    Unit tests and pure-function probes only; never run in a real shell against the real tools or on Windows.
  - Ordinary-command false positives (owner report 2026-11-19, engagement projects): (1) `security` as data in inline
    code no longer denies. The two loose patterns (a `security` literal closing an array / call / statement, and
    `| security`) moved from `CUSTODIAN_CODE` into `codeRunsBareSecurity`, which reads a subscript key (`df['Security']`),
    the only argument of an output call or a non-returning string method (`print('security')`, `console.log(...)`,
    `.count(...)`; never `get` / `replace` / `split`, and the call must not be handed to another call) not piped on, a
    one-command sentence tail of letters and `,:.'-` whose program word ends in `,` / `:`, a later element of a list of
    letter-only literals whose argv runs no `security` (not `['sudo', 'security']`, `['timeout', '5', 'security']` or a
    list headed by a shell / wrapper / `ARGV_RUNNERS`), not indexed or sliced and not handed to a call, and a markdown
    table row in such a list as data. The literals the old trigger matched (a string ending in `security` before `]`, `)`,
    `;` or a line end) otherwise still deny when they are a command string handed to a call, a first array element,
    an assignment or a concatenation, and so does `| security` in a command string; past 256 triggers or a literal longer
    than 4,096 characters it denies. Gaps the old trigger already had (a literal followed by `,`: `run('security',
    input=...)`, `['security', '-q']`; awk `print "x" | "security"`) are unchanged. (2) `PS_DPAPI` is
    `ProtectedData|CryptUnprotect|DataProtector|(?<![\w.])Unprotect(?!\w)`: an Excel sheet's `$ws.Unprotect()` and
    `Unprotected` pass; `::Unprotect`, `Unprotect-CmsMessage`, reflection on `'Unprotect'`, `DpapiDataProtector` deny.
    C# compiled through `Add-Type` calls `ProtectedData.Unprotect` with a dot, so a class name spelled with an escape
    (`ProtectedData`) and `.Unprotect` now passes; the class name escape already defeated the gate before.
    (3) Root cause of `[ -f x ]` being refused: `expandShellGlobAlternatives` answers an unclosed `[` with 'unreadable',
    and `wordMayBe` / `hasShellGlobGroup` / `programIsCli` read that as "may be any name"; the same route refused the
    markdown-row here-document (its body word `["| Area |",` made the segment look like `npx`, whose "command text"
    `| Security | Dana |]` then piped into `security`). A word whose only glob character is an unclosed `[` (no `]`,
    `*`, `?`, `(`, `$`, backtick or backslash) is now literal (`literalOpenBracket`); `[o$x` still fails closed. New
    honest limits: printed output piped into a shell (`python3 -c "print('security')" | sh`, as `echo security | sh`
    already passed) and data lists a later run-time step hands to a process. Checked by unit tests
    (`selfControlGate.test.ts` "ordinary commands the gate refused", win32 and POSIX contexts, plus scan-cost entries)
    and a direct `checkSelfControlDenial` probe of every reported sample; not run in a real shell or by an agent.
  - PR 47 (self-control boundaries, outside contributor; fixes from its review, 2026-11-12): the gate also protects each
    project's team-files approval state (`<data>/projects/<id>/team-files/`, both spellings, project ids re-read on every
    check; the sibling product's existing project folders are enumerated, a linked or unreadable `projects` folder fails
    closed at its parent; `src/main/teamFiles/protection.ts`, wired in `bootstrap.ts`). `cliSegmentReadings` reads the
    text several ways (`SegmentReading`): bash/zsh full grammar (backslash escapes and backslash-newline joins, `#`
    comments only after a blank or operator, `$'...'` but not `$$'`, here-document words read as bash reads them, quoted
    bodies dropped and unquoted bodies expanded (a here-document inside backticks, a `$'EOF'` delimiter or a body whose
    substitution runs past its delimiter leaves the text open), arithmetic `$((...))` / `((...))` / `$[...]`,
    `$(...)` / `${...}` (nested braces) /
    backticks nesting with a context stack, backticks ending at the first unescaped backtick, `case` patterns counted
    only in command position); a fail-closed backstop refuses (as unchecked) a command the tool's shell grammar leaves
    inside an open quote, substitution, parameter or here-document (`readingLeftOpen`, read before data here-documents
    are cut; nested `bash -c` / `pwsh -Command` texts too); bash plain (escapes only, no
    comments, strings or bodies); quotes only (the pre-PR reading); full grammar absorbing every zsh glob group (zsh keeps
    `orga(i|x y)` one word); PowerShell, always (backtick escapes, block comments, here-strings, smart quotes, `${...}`
    names holding quotes). Every segment of
    every reading is checked; a pipe's look-back stays within its own reading; a segment text an earlier reading already
    checked is skipped. A bracket expression never spans an operator, `${...}` stays one word only with a plain body,
    zsh `=(...)` is a process substitution, zsh glob qualifier code (`*(e:'...':)`, `*(+cmd)`) is read from the raw text
    (past 256 texts the command is unchecked), a variable in a program word reads as `*` with three letters of "orgai"
    kept (and as its `${x:-word}` default or `${x/#/word}` replacement; `$'orgai'` / `$"orgai"` as `orgai`, ANSI-C
    escapes decoded), `programIndex` reads any number of
    wrappers, every `-c`-style flag (clusters, `-com`, `//c`, `/r`; option values skipped) and Windows PowerShell's first
    two positional words nest, as do csh / tcsh / mksh / `busybox`, the CLI scan refuses texts over 256 KB, and an
    unmatched `)` or unclosed `[` no longer refuses a command. Glob names and path components match through
    `matchGlobTokens` (a state set, linear), never a RegExp built from `*`. Checked by unit tests only
    (`selfControlGate.test.ts` "segment splitting gaps (PR 47 review)" with the Reviewer's candidates, "Wave 7 scan cost",
    `referenceDirectories.test.ts`); never run in a real zsh, bash or PowerShell, and the zsh / PowerShell grammar facts
    are from memory. This is still a text check: crafted shell syntax gets past it, and neither the union of readings nor
    the backstop is a guarantee (Reviewer, four rounds; each round found new bypasses, the later ones all also bypass
    origin/dev). Known open classes (pre-existing on dev, not fixed here): approval state forged by writing into a
    parent folder (`cp -r <forged>/. <data>/projects/<id>/`; definite mode counts only paths at or under a protected
    folder and the scanner does not know which word a command writes to); more `case` / reserved-word corner cases in
    the full grammar; unusual here-document delimiters; `segmentWords` ignores backslashes, so a nested `bash -c` /
    `eval` text with escaped quotes is misread; cmd's own quoting (`'` literal, `^` escapes) and PowerShell `--%`; wrapper
    options with values beyond the ones listed in `WRAPPER_VALUE_OPTIONS` / timeout `-s` / `-k` / env `-P`; negated
    bracket classes in program names and paths are compared after case folding (`/usr/bin/[!S]ecurity` passes; macOS
    reaches the vault key that way; the Reviewer's suggested fix is to match globs against a case-preserving base name,
    lowercasing only literal characters, since `binName` lowercases before the class is parsed); a zsh group without `|` (`orga(i)`); the path scan's here-document handling grows
    faster than linear on many `<<` starts (thousands take seconds). Tracking is private (SECURITY.md), not a public
    issue.
  - PR 70 (Bash gate false positives, outside contributor, 2026-11-23; review and recheck fixes 2026-11-25). Allowed
    now: an inline interpreter code operand (`node -e` / `-p` / `--eval`, `tsx -e`, `python3 -c`, `perl` / `ruby -e`,
    `php -r`) is not read as a program name or a script word, so JS / Python text in it (globs, brackets, `orgai`-named
    folders in a relative import) passes; quoted brace text (object literals, destructuring) is not brace-expanded;
    a data here-document
    body holding shell keywords (`case`) or `[]` is cut before scanning; a literal `[]` (an empty array, `echo []`) is
    read as text, not as an unreadable glob. Still refused: inline code naming the installed CLI package or a CLI folder (as a token, split also on `+ [ ]
    { } = :` so `file://` URLs and assignments are read, or as the whole operand, as before the PR, except the file-name
    glob reading of an operand holding a blank), and custodian, vault and environment words in it; a program-position
    glob that may match an orgai file name however few of its letters it keeps (the zsh `=name` spelling too); a bracket
    class holding `,` or `=`; unreadable globs (ranges, wildcards, groups past the limits); brace lists after quotes zsh
    or bash do not open; zsh qualifier code anywhere in a text that holds `<<` (a body fed to zsh); executable
    here-document bodies; a `${...}` holding a quote keeps stripDataHeredocs from cutting. Narrowed again by the recheck:
    a code here-document body line starting with a wildcard (a JS continuation `* 3`, Python star unpacking) is refused,
    and every `(` that continues a word is read as a possible zsh qualifier, quoted or commented or not (the bash
    lexer models bash, not zsh, so a lexer filter was dropped; that false positive was not removed; narrowed again in
    2026-12, next item). Checked by unit tests only
    (`selfControlGate.test.ts` "inline code, array literals, destructuring braces, and Markdown heredocs" with the PR's
    seven commands, "PR 70 review: scanner loosening closed again", "PR 70 recheck: program globs and zsh qualifiers in
    here-document bodies"); never run in a real bash or zsh.
  - Ordinary work commands (owner report 2026-12: reports refused with the CLI text while editing files and using
    skills). Measured cause, not the `.orgai` folder: of 366 distinct refused Bash calls in the 60 newest run records,
    241 were still refused on dev, almost none running the CLI or touching a control file. Rule: deny only definite hits.
    (1) A word names the CLI only where a shell runs or reads it: the program word (and wrapper option values, as
    before), an interpreter's options and its script (the first positional word not right after an option; the script's
    own arguments are data: `node x.mjs --cwd <repo>`), a shell's script, `.` / `source`, a redirect into a shell or
    interpreter, a package runner's own options and package word (`npx tsc -p <repo>` names `tsc`; a runner option
    written without `=` may take the next word, so `npm --prefix /tmp exec orgai`, `pnpm -C d dlx x` and `yarn --cwd x
    orgai` are read both ways, and a `true` / `false` after any option is its value (npm's parser: `npx --yes true
    orgai-cli`); a walk past 64 option words is unchecked and every walk step counts against the scan's work budget; a word that is exactly a runner's name elsewhere, also
    through backslash escapes, still starts a runner reading: `taskset 1 npx orgai`, `taskset 1 n\px orgai`; not through
    globs, `taskset 1 np? orgai` is a limit like unlisted wrappers), a command text (`-c`, `-Command`, `--call`, `env -S`, `script -c`, `find -exec`, eval, trap,
    iex, a here-string) and a word piped or substituted into a shell (producers: in `$(...)` and pipes, the value of
    `--repo` / `--root` / `--prefix` / `--cwd` / `--dir` / `-WorkingDirectory`, gh / git `-C` / `-R` / `-p` and an
    `owner/repo` slug given to gh or git are skipped, never for echo / printf; a program printing such a value into a shell,
    `npm --prefix <x> prefix | sh`, is text a program generates, a documented limit). (2) A path (a word holding a
    separator: a bare `orgai` is looked up on PATH, so `echo orgai x | sh` and `. orgai` stay refused) whose base name is
    exactly `orgai` at a script or data position is no launcher when it is the run's working folder or an ancestor of it, or an
    existing folder (a memoised stat per scan, host platform only): this repository's folder is named OrgAI. The program
    position and a runner's package word keep plain matching (`npx <repo>` runs the folder's bin `orgai`). (3) Quoting is
    honoured: the CLI scan's words keep a quoted `* ? [ ] { } ( ) |` (and `$` / backtick inside single quotes) as a
    private-use stand-in (`cliWordsOf`), so a jq filter, a grep pattern or `"run $i exit $?"` is plain text to every name
    check, the custodian rule included; where a word is read again as code (textRunsCli, producers, here-strings, inline
    code) the stand-ins are turned back, so `bash -c 'orga* x'`, `eval 'orga* x'` and `echo 'orga* x' | sh` still glob.
    One exception: a program word's quoted glob that keeps three letters of `orgai` or reaches a CLI folder still counts
    (PowerShell's call operator resolves wildcards in a quoted path, `& '...\npm\orga*.cmd'`; `watch 'orga*'` runs `sh
    -c`). A quoted program glob keeping fewer letters (`& '...\npm\o*.cmd'`) passes: a limit like `taskset 1 np? orgai`.
    Inside double quotes `$`, backticks and a `${...}` / `$(...)` body stay active (`"${x:-orgai}" status` is refused). A
    bash reading's segment is split into words with bash's quote escapes (`\"` inside double quotes, `\"` / `\'` / `\\`
    outside; other backslashes kept for Windows paths): the PR 47 open class "segmentWords ignores backslashes" is closed
    for the bash readings, not for the quote-only and PowerShell ones. A
    variable inside a glob now stands for any text at its place instead of making the word match any name. Escaped
    backticks and `\$(` open no substitution; a `$(...)` inside double quotes stays in its word (its body is read as
    segments of its own; not when the body holds `case`, whose pattern `)` the paren matching cannot tell apart, and at
    most 8 deep), so `bash -c "a '$(x)'"` keeps its whole `-c` text. (A rule dropping a segment before an unmatched `)`
    as a `case` pattern was tried and removed after review: a case pattern inside `(...)` or `$(...)` pairs with the
    opening parenthesis and hid the command after it.) A zsh qualifier needs a `(` unquoted in the bash full or plain reading or in a
    here-document body read on its own (a body fed to zsh is zsh code; the H5 cases stay refused). (4) Code an
    interpreter runs is read for definite names only (`inlineCodeNamesCli`): the scoped package, a path-like token or the
    whole operand that is an orgai launcher or lies in this install's CLI folders; no glob reading, no letter counting.
    `cutCodeHeredocs` cuts a quoted-delimiter body out of the CLI scan when a code runner reads it or cat / tee writes it
    to a non-shell file (`.mjs`, `.py`, `.json`...), top level, its line pipes nowhere and no piece of the command runs
    shell code (a shell, PowerShell, `.` / source, eval, iex, xargs, parallel, a non-interpreter run by its path); the
    body is then read for definite names, vault / MCP words, `/proc/<x>/environ`, custodians and ELECTRON_RUN_AS_NODE
    assignments (codeBodyHit). (5) Path scan: the cut text is read strictly; each code body and the extra spellings
    (quotes read as spaces) read a glob group they cannot read as written (`groupsAsWritten`); a trailing `**` names
    the folder's entries like `*` (with `shopt -s globstar` bash would name every file below, `cat ~/.config/**`: a
    folder named as a whole, a limit like `grep -r x <parent>`); a `**` with components after it counts only when the
    protected path itself or an entry under it (listed from disk once per gate call and shared by its spellings, at most
    4,096 entries, no links followed; answers memoised, at most 256 deep globs read per check; fail closed past either
    bound or on another platform than the host's) can end with them,
    so the `/**\n` doc-comment anchors in edit scripts (read as `/**/n` on win32) pass and `/**/daemon.secret` does not;
    a parenthesis after a blank or `$` is never a glob group, and quoted text inside a group is literal. (6) Unchecked
    stays for real limits; `||` no longer counts as a pipe on a here-document's line, and `$'`, `((` and `case` stop the
    here-document cut only outside quotes. Env-word rule kept as is (decision: a search pattern for `ORGAI_` is the leak
    path `printenv | grep ORGAI_`, and a code body can read `process.env`). Measured with a replay of the 366 calls on a
    fake data folder (win32, cwd the repository): HEAD 241 refused (168 CLI, 52 files, 21 unchecked), now 28 (14 CLI, 7
    files, 7 unchecked). Left refused, by reason: 12 only through the quote-only and PowerShell readings misreading a
    bash `\"` or `` \` `` inside double quotes in grep patterns, sed scripts and inline edit scripts (kept: review round 4
    reads every grammar since the scan does not trust the tool's; with the bash readings alone these 12 pass, an owner
    decision); 4 by the env-word rule (`ORGAI_` in a grep pattern or a code body, `orgai_` case-insensitively); 3 edits
    of the gate's own tests carrying DPAPI, custodian or CLI-path attack text (1 of them also in the 12 above); 1 `case
    "$q" in ... *) ...` whose bare `*` pattern reads as a program in the readings that do not model `case`; 1 python
    body naming a file in this install's `src/cli` (rule 4: a CLI folder path in code is definite); 1 unquoted-delimiter
    body (`<<E`) holding `name(…, '… orgai …')`, read as possible zsh qualifier code; 3 multi-line `node -e` scripts
    whose object literals overflow the path scan's brace spelling (1,024 words; it expands quoted braces too because a
    quoted text may be a `bash -c` text); 2 commands bash itself refuses (an unclosed backtick inside double quotes); 2
    `python3 - <<'EOF'` with no closing `EOF` (open text). New
    honest limits: a glob in inline code (`execSync('~/.local/bin/orga?')`) and a bare `orgai` in code are not read; a
    code file written by cat that an interpreter's inline code later hands to a shell (`node -e "execSync('sh x.mjs')"`).
    Checked by `selfControlGate.test.ts` "ordinary work commands the gate refused" (62 curated, shrunk corpus commands
    expecting null, the true positives beside each family, and the security Reviewer's commands for this change: case
    patterns in parentheses, bare `orgai` on PATH, `true` / `false` after a runner flag, a quoted PowerShell wildcard
    path, `watch 'orga*'`, git with a here-document; plus two hostile-text timing entries for the runner walks), the
    changed pins of earlier tests (same commands still refused, now with the text of the rule that reaches them),
    `referenceDirectories.test.ts` (trailing and deep `**`, groups, `groupsAsWritten`), and the replay (a scratch test,
    not kept). Unit tests and the replay only: never run in a real bash, zsh or PowerShell, nor by an agent; Codex and
    PowerShell-tool paths only unit tested; the PowerShell wildcard behaviour of `&` is from the Reviewer's memory.
  - Agent runtimes: `runtime/claudeBinary.ts` `claudeExecutable(env)` is the one resolver (claude.ts runs, probes, completions and
    `anthropicAuth.ts`), evaluated per call: `ORGAI_CLAUDE_PATH` (absolute, existing regular file, not .cmd / .bat / .ps1 / .js /
    .mjs / .cjs; when set it decides), the app.asar.unpacked native package, the SDK per-platform package via `createRequire` from
    the bundle and then from the SDK's own folder, else `claudeRuntimeMissingMessage`. `claude auth status` runs `execFile` on
    that binary only; a `claude` on PATH or in a well-known folder is only named in the error. An apiKey connection also reports
    'error' when no runtime resolves. `runtime/codexBinary.ts` `lookupCodexBinary`: `ORGAI_CODEX_PATH` first (when set it decides; a
    POSIX `#!` wrapper that maps to no package is used as is, a Windows .cmd / .ps1 is refused), then `@openai/codex-<platform>-<arch>`,
    then a synchronous PATH walk (never the cwd). Hits are classified by content: native binaries used as is, npm shims mapped to the
    vendor binary and never spawned. `checkCodexBinary` runs `--version` (cached by realpath + mtime + size) in
    `CodexAppServer.start` and the OpenAI probe; outside 0.174.x it refuses ("Codex <v> is not supported; install
    @openai/codex@0.174.0"; the pin moved from 0.166.0 to 0.167.0 on 2026-11-12, to 0.169.0 on 2026-11-20, to 0.172.0 on
    2026-11-27, PR #71, and to 0.174.0 on 2026-12-11, Dependabot PR #78), except `ORGAI_CODEX_PATH`, which gets one run warning (a test ties package.json's pin to
    `CODEX_PINNED_VERSION`). Codex is a dependency of the npm package since 2026-11-23 (`scripts/lib/npmPackage.mjs` `NPM_RUNTIME_PACKAGES`): `lookupCodexBinary` step 2 finds the bundled per-platform binary, hoisted or nested, before PATH; `verify-npm` step 7 runs that binary and fails unless it is the pinned version and answers `initialize` (checked on macOS arm64 by a real install: `codex-cli 0.169.0; initialize answered`; other platforms by CI). The Codex MCP restart creates no app-server after End
    session; `codex --version` / app-server children untrack from `host/shutdown.ts` on 'error' and 'close' as well as 'exit'.
    Unit-tested with fake file systems and fake servers only; no real claude or codex binary was resolved through these paths.
  - Doctor (`src/cli/doctor/`): installChecks (channel, every `orgai` on PATH, shadowed newer one), runtimeChecks, secretsChecks (vault
    state 'absent' is ok on the CLI's in-process host (doctor never reaches an app host); reads `vault.json` metadata only
    without a host and never decrypts). `shimInstaller` `otherCli` prefers an npm or archive `orgai` anywhere on PATH; the shim path
    counts as this install's own only while an OrgAI shim sits there, so npm's link in `~/.local/bin` is named "The orgai command from
    npm (<v>) is on your PATH at <path>. OrgAI leaves it alone." and Install is refused (`CliShimRow`, `lib/cliShim.ts`; SUPERSEDED, removed).
  - Install row (standalone spec 5.3, replaces `CliShimRow` and the shim install half; the lines above are history): App settings >
    Terminal `CliCommandRow` (`cli-command-row`, `-status[data-state]`, `-install`, `-cancel`, `-remove-old`, `-text`, `-hint`,
    `-output`; `lib/cliCommand.ts`) over `src/main/host/cliInstaller.ts`. Status is metadata only (`orgaiOnPath.ts` also reads an
    `orgai-cli` package.json beside the bin; an empty login PATH falls back to the process PATH). Install: absolute npm from PATH,
    `install -g orgai-cli@<latest|next> --ignore-scripts`, cwd home, env scrubbed of ORGAI_/ANTHROPIC_/OPENAI_/CLAUDE_/CODEX_/AWS_/
    GOOGLE_/AZURE_, one at a time, cancellable, 200 lines / 64 KB output. `shimInstaller.ts` is cleanup only (ownership re-checked
    before unlink). IPC `app:cliCommandStatus|installCliCommand|cancelCliInstall|removeOldCliShim`. `e2e/install-row.mjs` uses a
    fake npm; Windows (npm.cmd through cmd.exe, taskkill) is unit-tested only.
  - PR #24 review fixes (2026-11-07, unit-tested only, nothing live): MCP secrets that leave argv (cli-standalone R3) go into the
    agent CLI's environment under random per-query names `ORGAI_MCP_<16 hex>_<n>_<k>` (Codex: per launch, `..._H<k>`). The
    self-control gate denies any word referencing ORGAI_MCP_, ORGAI_VAULT_ or ORGAI_CLI_VAULT_ (and shortened prefixes such as `ORGAI_` or `ORGAI*`)
    and, best effort, bare whole-environment dumps (env / printenv with no name, bare set / export -p / declare -x, compgen -v,
    gci env:, [Environment]::GetEnvironmentVariables). This is not a boundary: code runners, script files and stdio MCP servers can
    still read the environment (open Lows: compgen -A variable, `${!O@}`, wrappers, Read of /proc/self/environ). `validateSpec`
    refuses `${` in plain command, args, env values, URL, header values and per-project overrides; specs stored earlier are not
    re-checked. `claude auth status` never runs in os.tmpdir(), where a planted `<tmp>/.claude/settings.json` was loaded as project
    settings. Its probe children are tree-killed on timeout, abort and ConnectionService.dispose. `ps` / `lsof` / `secret-tool` come
    from fixed absolute paths (`systemBinaries.ts` psExecutable / lsofExecutable). `SecretStore.purge` removes a rolled-back MCP
    proposal secret without a tombstone. "Keep removed" on the Dashboard secret notice asks first (`secret-keep-removed-confirm`).
    `orgai secrets reset` moves the old vault aside (`vault.json.reset-*`) and does not delete it: those copies stay in the data
    folder, still encrypted with the old key, until removed by hand, and the gate keeps agents away from them. Tests and e2e that
    create vault key files use `src/main/testSupport/privateTempDir.ts` / `e2e/privateDir.mjs`: on win32 a %TEMP% that grants other
    accounts inheritable write makes keyFile.ts refuse the folder.
  - Unverified (Wave 7): Windows and Linux entirely (named pipes, the `withStartupMutex` win32 tests
    run only with an injected platform, DACL, DPAPI latency, taskkill / CIM paths); any real OS key store (keychain, DPAPI, Secret
    Service: only fakes, a key file and the macOS `ls -le` against temp dirs); the real `security` stderr shape; the real npm
    registry (publish, provenance, `NPM_PUBLISH_ENABLED` resolving from the environment, how npm treats a published shrinkwrap; the
    workflow YAML has not run; ci.yml's `none` install and the always-full dry run have not run in CI); verify-npm on Windows and
    Linux; packaged builds (pack:verify (e) boot, (f) certificate reader and (g) agent `--version` checks ran only against a fake runner); the Node
    version floor; a real Electron quit by eye; `scripts/probe-custodian.mjs`. Hidden e2e
    windows are the owner's local preference and are not in the branch.
  - Wave 5: `init`, `projects`, `org`, `team`, `worktrees`, `permissions`, `connections`, `models`, `usage`, `notes`,
    `mcp`, `skills`, `knowledge`, `kit` in `src/cli/commands/` over `src/cli/manage.ts` (`confirm` asks on /dev/tty
    whenever stdin is a terminal, else exit 2 without --yes). Contracts: `McpAuthorizeInput.openBrowser` /
    `announceUrl` with the `connections:event` 'mcp.authorize' variant (the browser is opened first; a failed open is
    logged and the flow keeps waiting), `EngagementNoteSaveInput.expectedUpdatedAt` (`stale_revision`). Exit rules
    beyond the spec: kit import is 1 when any item is refused; init is 1 when /stop ends the Architect before
    complete_setup; `mcp overrides` merges onto the stored map and a dropped name is 1. worktrees calls wait 10 min
    (the repo lock alone may take 60 s); `usage csv` to a terminal is sanitized. Org import / template replace never promise
    Desktop Undo (they say it cannot be undone; --json carries `previousRoles`); the TUI's `stopOnQuit` exits 130 only
    when the run ended or runs:stop succeeded, else 1 ("Could not stop ... The run keeps going."). Unit, inproc integration and e2e
    (`cli-projects`, `cli-org`, `cli-connections`, `cli-mcp`, `cli-skills-kit`) on macOS; SSH forward, device-code login
    against a real server and the Windows / Linux URL openers are unverified.
  - TUI org chart (2026-11-06, `docs/design/ux-review-tui-org.md` "Implementation notes"): the Agents pane folds finished
    subtrees like the app (`foldFinished`/`agentTree` now in `src/shared/view/`, renderer stubs; `treeRows.ts`; `h` and `/fold`
    toggle, Right/Left expand, one line per agent, selected row's activity in a footer), tree-first layout, `! N` / worktree
    chips, `n`/`N` to waiting agents, Enter on one focuses its card (`DecisionTray` `focusKey`), Enter on another agent opens
    `InspectorPane` (also `/agent`), `z`/`Z` subtree focus, `m`/`/focus`, run chips in the status bar with `[` `]`, a
    selectable `/runs`, `/usage` (`usageText.ts`), `/retro` (`session.startRetro`, `setup:retro`), `agent.message` kept as counts
    only (`TuiRun.messages`, no text). `keymap.ts` is the one key table behind hints, `HELP_TEXT` and the `?` overlay.
    No save-as-project (`runs:promoteQuick` is configure scope, the TUI has none). Verified by unit and ink-testing-library
    frames (120x40, 90x30, 100x24, inline 80x24, ASCII, screen reader); the pty steps in `e2e/cli-tui.mjs` and a real console
    were NOT run (Windows SKIP); `agent.message` forwarding to a tui client and the message marks are unverified live.
  - Wave 4: the Ink TUI in `src/cli/tui/` (ink 8.0.0, loaded only through `await import('../tui/index')`, the
    `out/cli/tui.mjs` chunk; lazyTui.test.ts): `orgai tui [--run]`, bare `orgai` / `orgai [--] <prompt>`,
    `resume` without --exec. `terminal.ts` owns raw mode, paste, cursor and the alternate screen (mode chosen once;
    TERM=dumb is inline) and holds SIGINT / SIGTSTP / SIGCONT while the pager owns the terminal (`suspendForChild`);
    `session.ts` `TuiConnection` owns the one shared client and every reconnect replacement (streams `keepClient: () =>
    true`), 'configure' only on a separate per-call connection for createProject. `DecisionTray` sends the exact 5.3
    payloads (revise `feedback`, rules deny `message`) with a 750 ms swap guard; its permission card offers `a` "Always
    allow for project" only when `projectScopeSentence` (shared `permissionCopy.ts`) has a sentence and main's `maxScope`
    is not 'once' / 'session', and that sentence is the confirmation question (cut with an ellipsis so "a/y to confirm"
    stays on the row); `TrayCard.projectMode` comes from the open project (`selectors.ts`, only for a run of that project),
    unknown otherwise, then a mode switch reads "may switch" (checked by `decisions.test.ts`, `DecisionTray.test.tsx`;
    the project record can be stale if another session changed its mode, main still narrows); `pager.ts` spawns the absolute path,
    shell-free; while the pager or a stop owns the terminal the App drops notifications, renders the last shown state,
    defers resizes to resume and Ink's stdout is wrapped in `terminal.ts` `gateWrites`. `orgai [--] <prompt>` aims the
    composer at a new run first (`App.tsx` `startLaunchRun`; never a runs:send to a focused live run, `--team` kept).
    Unit tests (ink-testing-library) and e2e `cli-tui.mjs` through a python3 pty on macOS (SKIP on win32);
    Merge Review, the real pager and CSI-u Ctrl+. on real terminals are not driven.
  - Text views (2026-11-23, owner: "I hate when I get stuck in this screen", after /evolve left him in `less`): every
    text a command shows (/help, /evolve, /usage, /logs, /runs, /sessions, /outputs, a card's full view) opens in the
    app's own view (`App.tsx` `openText`: q or Esc closes, the keys scroll). Only a diff (`openText(..., { pager: true
    })`: /diff, `v` on a worktree, `w` in the inspector) is handed to the system pager, and the default `less` gets a
    prompt that says how to leave (`pager.ts` `LESS_PROMPT`; a pager set through $PAGER keeps its own arguments).
    Checked by pager.test.ts, App.inspector.test.tsx, e2e `cli-tui.mjs` (Esc closes /logs) and `cli-parallel.mjs` (Esc
    closes /sessions), and the prompt once by hand in a pty with less 668 on macOS.
  - Wave 6 (history, removed 2026-11-08): the app-bundled `orgai` launcher, `app:cliShim*` IPC and `CliShimRow`. The packaged app holds no CLI, and the RunAsNode fuse stays on (accepted: the certificate reader runs the app binary as Node, so any local process can run JS as the signed OrgAI binary with its entitlements via `ELECTRON_RUN_AS_NODE=1`; the self-control gate's rule for that assignment is a text check; standalone spec section 2); `npm run pack:verify` (`scripts/verify-pack.mjs`) checks that, that the app keeps its own unpacked runtime packages, and (check (e)) boots hidden on the mock adapter with a temp `ORGAI_DATA_DIR` and quits cleanly (CI step is `continue-on-error` until (e) has passed once on both runners; standalone spec section 12). The only shim code left is cleanup of old OrgAI-written shims (`shimInstaller.ts`, Install row below).
  - Wave 3: adapters call `ctx.onRootTurnEnded` on every root turn end before 'idle' and expose `settlement()`;
    `ContinuationDriver.isSettledForTurn(gen)`; RunManager `trySettleExecRun` (pure `execSettle.ts`), stall watchdog,
    idempotent `finalizeExecRun` -> one `run.finalized` with `RunSummary.execOutcome`, chain budget (an override `maxBudgetUsd` 0
    is real; a stored project cap <= 0 is no cap, `projectBudgetUsd`), headless decision policy (`decisionPolicy.ts`), `expectedRevision` / `DecisionOutcome` on every decision
    method, tombstones (`decisionIndex.ts`, socket-only `runs:findDecision`). Widening overrides need 'configure'
    (`allowWidening`, never persisted; only the timer-driven waitForReset resume keeps it, and an operate-only
    `resume --exec` drops carried allowPeerMessages / allowUnpricedBudget). `runs:stop` ends a paused run (an exec
    one in flight finalizes 'interrupted'); a waitForReset run that can no longer resume finalizes 'rate-limited', and one
    continued as a desktop run finalizes 'interrupted' first; a Claude report's hand-back (until the next root init or
    `REPORT_HANDBACK_GRACE_MS`) keeps the session unsettled; policy merge holds never count as denials; exec timer
    overrides are capped at `MAX_TIMER_DELAY_MS` (2^31 - 1 ms). CLI `orgai exec` / `-p`,
    `resume --exec` (`decide` and `runs send / interrupt / stop` removed 2026-11-08); exec followers subscribe `nonInteractive` so they never
    hold `humanGraceMs`. Mock markers `[mock:exec-plan|exec-blocked|exec-question|turn-fail|rate-limit|exec-slow]`.
    Unit tests with fake adapters / query() / app-server and e2e `cli-exec.mjs` (macOS); nothing live.
  - Wave 2 (history; the app now serves no socket, the owning `orgai` serves it for its own in-process host only): owner-only socket `src/main/host/socketServer.ts` (`ownerProof`, an in-memory key, grants every scope to the process that started the host). `runtime/selfControlGate.ts` (before every rule and mode in claude.ts, codex.ts, mock.ts) denies the orgai CLI (file names, this install's `out/cli` / `src/cli` via `setOrgaiCliRoots`, ELECTRON_RUN_AS_NODE assignments) and reads, searches or shell words reaching `<data>/run`, `<data>/secrets.json`, `<data>/codex`, `settings.json` and `auth-cwd` (cross-product: the other product's default data folder, its control entries plus `vault.json`, is protected for both products through `controlProtectedPaths(..., { otherProductDataDirs })`; an env override of the other product's folder is not covered, spec 13) (home variables and globs followed; Grep rooted at or above them denied, unless every Grep filter given (`glob` and `type` both, a `glob` with no whitespace and no comma outside braces) or the Glob pattern only matches source / document extensions). A shell command the gate cannot read to the end (over 256 KB, 20,000 words, 40,000 parts or 2,000 segments, shells or quoting nested past three levels), an internal gate error, or a run whose protected paths are unavailable is denied (`SELF_CONTROL_UNCHECKED_MESSAGE`), never handed to bypassPermissions. Data-only Bash here-documents are left out of the scan (`stripDataHeredocs`; never next to an option, or its GNU / git prefix, that reads file names from stdin or runs a program, and never for sort, whose `--compress-program` runs it), a pipe into an interpreter running a script file is data, and test runners over this install's own `src/cli` test files are allowed (PR #18 review M2 / M3; cli-spec Wave 2 notes). Program and script words are read after brace expansion, backslash escapes and globs (`<Resources>/bin/orga?`), and pipes / here-strings into a shell and `$(...)` bodies are scanned (Wave 6 review; limits in the file header). The CLI is `src/cli/` (bundled `out/cli/orgai.mjs`, `npm run cli`); its help and completions read `commandTable.ts`; host text goes through `sanitizeTty`. Unit, integration (real inproc host) and e2e (`cli-readonly.mjs`) on macOS only.
  - Wave 1 (`src/main/host/`, Electron-free): `bootstrap.ts` `bootOrgAIHost` builds every store and service and runs
    housekeeping; `index.ts` is the Electron shell over it (windows, menu, notifications, quit gate). `dispatcher.ts`
    `HostDispatcher` owns every request handler (`invoke` desktop path; `invokeRpc` wire path: `registry.ts`
    `gateRequest` -> `unknown_channel` / `scope_denied` / `bad_request`, mutations refused `host_draining` while
    draining, an `inFlightRpcMutations` lease each, `host.status` / `host.stop` served here, `host.stop` holds no lease
    and a second stop joins the drain); `ipc.ts` is a thin adapter (one handle per dispatcher channel plus the 18
    `DESKTOP_ONLY_CHANNELS`; arg builders moved to `host/args.ts`, re-exported, deep validators added for the decision
    and run-message channels). `HOST_CHANNEL_REGISTRY` maps every channel (registry.test.ts: dispatcher channels equal
    the socket-invokable set); `params.ts` is shallow. `events.ts` `HostEventBus` carries the 8 socket-subscribable
    pushes (the shell forwards them to windows; `app:focusRun` / `menu:action` / `projects:cloneProgress` stay window-only). `activity.ts`
    `HostActivityTracker`: `ACTIVITY_LEASE_KINDS` leases and polled sources (RunManager `activeResumeTimerCount` /
    `inFlightResumeCount`, MCP / connection OAuth flows, Team assistant and skill evaluation in-flight counts, repo
    locks), idle exit (`ORGAI_DAEMON_IDLE_MINUTES`, default 30, 0 = never) armed only by the desktop's 'Keep working in the background' mode (`goBackground` in index.ts), never by the inproc CLI host; one shared
    drain: 'draining' at once, quiesce (CapabilityService.dispose), forced: RunManager.stopAll quit within 3 s else
    `markQuit`, then up to 10 s for writers, then `ownership.release()`. Unit-tested only (registry, params, args,
    dispatcher, activity, events, bootstrap, ipcAdapter, runManagerActivity, a booted mock host over `invokeRpc`).
    Open: desktop `invoke` ignores draining; a forced drain past 10 s releases with writers in flight (logged).
  - Repository lock: `worktrees.ts` `withRepoLock` (delegating to `runtime/repoLock.ts`) serializes ALL git operations
    per repository, keyed by the common git dir, across processes through `<commonDir>/orgai-repo.lock` (owner.json with
    pid, start time and host instance id, 2 s heartbeat, 60 s `RepoLockTimeoutError`, dead or leftover owners reclaimed
    with a read-only index.lock / MERGE_HEAD notice, carried on the lease as `repoLockRecovery()`), reentrant per async
    call chain (`RepoLockLease.released` stops detached work from reusing an ended scope) and never held across a merge
    review. A worktree and the main checkout of one repo now queue behind each other; different repos do not. The
    info/exclude line follows `git rev-parse --git-path info/exclude`, so linked worktrees and `.git`-file checkouts
    write the common dir's file. Unfinished git state (spec 3.2 (5) 4): under the lock, integrateWorktree (target and
    worktree), commitLeftovers and discardWorktree (the worktree) first look for index.lock, MERGE_HEAD,
    CHERRY_PICK_HEAD, REVERT_HEAD, rebase-merge / rebase-apply in the checkout's git dir; if any is there they run no git
    command (no merge --abort, worktree remove, branch -D, add or reset): integrate answers 'conflict' with a message
    naming the files (and the reclaimed lock), commitLeftovers an error, discardWorktree throws `UnfinishedGitStateError`
    (maintenance answers ok: false). A git-layer throw settles the worktree 'conflict', never stuck 'merging'.
    Unit-tested with real git repos (repoLock.test.ts, worktrees.test.ts, incl. the contended 2-actor test) on macOS only.
  - Host ownership (`src/main/host/ownership.ts` `acquireHostOwnership`, pure Node): index.ts calls
    `app.requestSingleInstanceLock()` after the userData override, then takes `<data>/run/` before any store is built
    (RunStore's constructor rewrites live runs): `startup.mkdir` mutex (a live holder is never robbed; a dead one is
    reclaimed by rename to `.stale-<uuid>`), `daemon.json` (`DaemonInfo`, tmp + rename, starting -> ready -> draining,
    rewritten only by its own hostInstanceId), and, only for the in-process CLI host, `daemon.secret` (0600) and a per-instance
    listener `d-<hostInstanceId>.sock` (runtime-dir fallback past 100 bytes). The desktop passes `listen: false` (daemon.json `listening: false`, no secret, no listener). A confirmed live pid in daemon.json is never robbed (HostAlreadyRunningError); a failure shows
    a startup dialog and quits; released on will-quit and process exit. Liveness and start times: `host/processInfo.ts`
    (darwin `ps -o lstart=` under LC_ALL=C TZ=UTC; `processLiveness` 'same' / 'unconfirmed' / 'dead'; the async
    cached form in ownership and the repo lock; win32 self start time from Node's time origin, compared within 10 s),
    ids `host/identity.ts` (12 hex). Review fixes (Group A, unit-tested; Windows UNVERIFIED): an unconfirmed pid with a
    dead endpoint (unless its daemon.json says `listening: false`: the app never listens (`listen: false`) and has no
    listener (history: Terminal access), so it counts as running and only a 'dead' pid is reclaimed, except by an Electron launch, which holds the
    single-instance lock and so reclaims an Electron incumbent's record, `singleInstanceLockHeld`; the in-process `orgai`
    keeps the refusal), or an unconfirmed startup.mkdir owner past
    60 s, is reclaimed; an unreadable daemon.json refuses
    (`daemon_json_unreadable`) unless it names a dead pid; refusals name `<data>/run`; renames retry transient win32
    EPERM / EBUSY / EACCES (`host/fsRetry.ts`); icacls is fatal for inproc (and for setListening(true))
    (`secretAcl`; a best-effort desktop acquire gets `secretAclWarning`, which the socket server reads at every hello
    through `secretAclProblem` and refuses while set, never cached; the server runs no icacls of its own); system programs run by absolute path from the temp dir and git through
    `host/systemBinaries.ts` `gitExecutable` (never a cwd); the repo lock also counts a fresh heartbeat as live; win32
    shims write non-ASCII paths as `%LOCALAPPDATA%\...` (`batchPath`). Crash injection at every boundary
    (`OWNERSHIP_BOUNDARIES` / `RELEASE_BOUNDARIES`) in ownership.test.ts.
  - `log.ts` no longer imports electron (app hooks in `electronLogHooks.ts`); `host/noElectronImport.test.ts` imports log.ts,
    the host modules, the stores, RunManager, the adapters and services with electron mocked to throw.
  - Pure view-models moved to `src/shared/view/` (no renderer, DOM or React imports, `noRendererImports.test.ts`); the old
    `src/renderer/src/lib/<name>.ts` paths are thin `export * from '@shared/view/<name>'` re-exports (reexports.test.ts),
    so renderer imports are unchanged and new pure view logic the CLI also needs goes in `src/shared/view/`.
  - Contracts in types.ts: `HOST_IPC`, host wire-protocol types, `RunOverrides`, `HeadlessDecisionPolicy`,
    `DecisionOutcome`, `ExecOutcome`, `RunEndedBy` 'policy' / 'budget', `run.finalized`, bundle / CAS inputs. RunStore
    keeps 'policy' / 'budget' and a finalized exec run's endedBy on read (runs.test.ts). Nothing emits them yet.
  - `host/jsonCodec.ts`: safe reviver (`parseJsonSafe` drops `__proto__` / `constructor` / `prototype` keys) and a per-channel codec
    (`CHANNEL_JSON_FIELDS`) that carries undefined / clearable optional fields over JSON; `jsonRoundTrip.test.ts` walks
    every request and push channel. Not wired to any transport yet.
  - MCP secret env clashes (`shared/mcpSecretClash.ts` `secretEnvClashes`): `codexProtocol.ts` refuses a later stdio
    server whose secret env name another enabled server uses with a different value (a run summary line, no config
    line); MCP Settings rows show `secretClashLine`. Unit-tested; the Codex side is not run live.
  - Bundles and CAS: `SkillServiceApi.libraryAddFromBundle` / skills `readBundle` (host-validated relative paths,
    caps, shell-injection refusal), kit export / import from a bundle with an optional `targetDigest` compare-and-set
    (`kit/bundle.test.ts`); `knowledge:saveNode` takes `expectedUpdatedAt` (stale -> `stale_revision`) and
    `appendFacts`, and with `nodeId` may omit kind and name (an append-only save that never reverts a rename).
    Unit-tested only (serviceBundle.test.ts, knowledgeAppend.test.ts).
  - PR #18 review fixes (2026-11-05, cli-spec "Review fixes, PR #18"; unit tests on macOS, e2e:free on macOS, nothing
    run on Windows): window close asks before working runs go to the background (`RunManager.workingRunCount`; the
    `liveRuns` source is `busyRunCount`, runs waiting on the user do not count); `NARROWS_FROM.default` drops
    'dontAsk' (M1); stall watchdog ceiling `EXEC_STALL_BUSY_ROUNDS` (M4); a transient index.lock is re-checked before
    a merge refusal (M5); `--prompt-file` for untrusted prompts (M12; the .cmd passes %* through cmd.exe);
    `--from-env` secrets leave the environment before a host is spawned (M13); JSON output escapes C1 / bidi / U+2028
    (M15); `trustSystemCertificates` after the single-instance lock and in the in-process `orgai` (M16); cli-exec.mjs drives
    the win32 interrupt through `runs stop` (H4, unrun on Windows; command removed 2026-11-08); dev's 7 channels in the registry and dev's
    knowledge / transcriptRows bodies in `shared/view`, reexports.test compares export names (H5, H6).
  - Unverified: Windows named pipes and their ACLs, Windows / Linux process start times, packaged builds, the startup
    dialogs by eye.
- Run staffing in the CLI and TUI (orchestration-efficiency 4.7; checked by unit tests only, no live run):
  - `exec` and `resume --exec` take `--goal balanced|speed|cost` (`overrides.goal`; a bad value is a usage error naming the
    three). Text mode prints one line per staffed report from `staffing.updated`, once per assignment that has an
    `agentId`: `engineer-1 on everyday / medium (chosen by the orchestrator)`; json and stream-json are unchanged.
  - `src/cli/staffingText.ts` holds the pure words (label, reason from `source` and `note`, newest assignment per agent);
    `src/cli/tui/planGraph.ts` is a thin view over `src/shared/planGraph.ts`, the one ready / waiting definition shared with the host (`readySteps`) and the desktop app: ready = pending, every existing `after` done or skipped, and of two parallel steps sharing a path the later waits for the earlier, so the TUI ready count matches the host's.
  - TUI: agent rows end with the staffing text (dim) only when the whole row fits with it; the inspector has a
    `staffing` fact line; the plan pane adds running / ready / waiting-on (two titles, then "and N more") and the step's
    pick for plans where any step has `after`, `paths` or `staff`; the status bar adds "N working" and "N ready" (first
    segments to give way) for runs with staffing data or a graph plan. All run text goes through `safeLine`.
- Seeing models (cli-parity 3.1, first two bullets; unit-tested, no live run): at a work run's start (not mock, not
  setup-like) RunManager emits `runModelLogs` (`src/main/runtime/runModels.ts`): one `info` "Models: deep = <id>,
  everyday = <id> (Anthropic); fast = <id> (OpenAI)" from the roles' `model` / `tier` on each role's connection, and
  at most one `warn` "Model check: ..." for a tier on an older family member (`compareModelIds`: numeric tokens are
  the version, the rest the family; dates, `[1m]`, provider prefixes set aside; cannot tell = no warning), on a
  catalog entry whose `source` is not `discovered`, or on a connection with `modelsError` (RunManagerOptions
  `modelsError`, ConnectionService `modelsErrorFor`). `exec` text prints warn / error logs and the Models line
  (`execLogLine`, also from the snapshot's `logs`); the TUI makes the Models line a notice. `staffingLabel` reads
  "everyday (claude-sonnet-5-5) / medium"; tree rows carry `model` / `staffingPick` / `connection` (the last only when
  the run spans several connections) and `fitModelText` cuts the id first, then drops it, then the text. The
  inspector lists every `usage.models` entry; the status bar and `runs show` (`Model:`) show the root's live model
  (`run.model` now sets `summary.modelSelection` in `state.ts`).
- Run control (cli-parity 3.5, branch cp/runControl, 2026-11-10; unit and ink tests only, nothing live, e2e rows added
  but not run). The live model switch's guard (`performModelSwitch`, `modelSwitchBlock`, `needsModelHandoff`, the
  handoff wording) moved to `src/shared/liveModelSwitch.ts`; the renderer's `lib/liveModelSwitch.ts` re-exports it.
  `src/cli/modelSwitch.ts` loads the connected connections' catalog, resolves a tier (the run connection's
  `tierModels` via `modelForTier`) or id, and switches through the shared guard (a host request for a transcript
  handoff is retried once after confirming). `orgai runs model <run> [<tier|id>] [--connection] [--yes]`
  (`commands/runsModel.ts`; `runs list|show` stay hostless, `runs model` starts a host) and TUI `/model` (a pick
  overlay without an argument). `orgai resume <run> --now` (`commands/resumeActions.ts`: runs:resumeNow in the TUI's
  prepare, then the TUI follows the resumed run) and `--cancel-auto-resume` (one-shot). A pause exists only inside the
  orgai that ran the run (a new host's boot normalization ends it), so from another terminal both answer "Run is not
  paused" plus a hint to `orgai resume <run>`; inside the TUI `/resume-now` and `/cancel-resume` act on the followed
  paused run, whose completion block (now also shown for paused runs) names them. Run flags: `/new` and `/ask` take
  `--goal`, `--permission-mode`, `--strict-delegation`; bare `orgai` takes exec's run-shaping flags for the first run
  (`runStartFlags.ts`, validated by exec's `overridesFromFlags`, `execMode` dropped; headless-only flags are refused).
  `session.ts` sends `overrides` on start, continue and quick; widening ones go through a one-call 'configure'
  connection (`callConfigured`), as exec asks for 'configure'.
- Approvals at the terminal (cli-parity 3.4 and principle 4, branch cp/approvals, 2026-11-10; read-only as built; unit,
  ink and in-process integration tests, e2e rows in `e2e/cli-org.mjs` not run). What ships:
  - `orgai team files [status]` (read scope, `teamFiles:listAttention`): each pending change with the gate's summary,
    "May spend more: ..." first, tools gained, MCP target, secrets, reach, git's view of who wrote it (OrgAI records no
    author) and, when undo is open, what Undo would bring back (`TeamFilesStatus.undoChanges`, filled by the
    listAttention handler from `TeamFilesService.undoChanges`; the service's own status and the desktop push do not
    carry it). `orgai projects trust [show]` (read scope, `projects:folderConfig`). Both with `--output-format json`.
  - `exec` and `resume --exec` print one stderr line (text mode) before the run while the project's team files wait
    (`approvalText.ts` `pendingTeamFilesLine`); the TUI shows a notice on open.
  - TUI `/approvals` (aliases team-files, trust) is read-only: a text overlay with every waiting item in full (the same
    words, prompts before and after, what Undo would bring back, a folder's own config) ending with "Approving is done in
    the OrgAI desktop app for now: a terminal cannot yet prove that a person, not an agent, is answering."
  - `orgai team files approve|reject|undo|commit|enable` and `orgai projects trust allow|deny` decide nothing: they say
    so, exit 2 and start no host, whatever flags follow.
  - No new channel or scope: the registry is unchanged; the desktop's team files decisions and
    `projects:setFolderConfigTrust` stay `desktop_only`.
  - The CLI starts Node with the inspector signal disabled (`src/cli/inspectorSignal.ts`; `src/cli/bin.ts` is the
    bundle's entry and loads it before the rest of the CLI, which comes in as its own chunk; `npm run cli` also passes
    `--disable-sigusr1`; `inspectorSignal.test.ts`). PR 47 adds the `#!/usr/bin/env -S node --disable-sigusr1` banner and a
    startup refusal at the top of `runCli()` (`sigusr1Disabled`: the exact flag in `process.execArgv` or as a whole word in
    `NODE_OPTIONS` and no `--no-disable-sigusr1` in either, else exit 1 with "refusing to start without Node.js --disable-sigusr1"); e2e scripts and `npm run cli`
    pass the flag. Checked by `packaging.test.ts` against the built bundle (refused without the flag, runs with it in argv
    and in NODE_OPTIONS, and through the shebang on POSIX); npm's Windows `.cmd` shim carrying the flag is unverified.
    The packaged desktop app flips Electron fuses (`electron-builder.yml` `electronFuses`: no `--inspect` arguments,
    RunAsNode kept for `systemCerts.ts`, `resetAdHocDarwinSignature: true` because flipping fuses breaks the unsigned
    arm64 macOS binary's ad hoc signature); `packaging.test.ts` checks the exact block. Dev builds (`npm run dev`,
    `out/`) have no fuses. The packed app was not built or launched for this change; the macOS ad hoc re-signing is
    unverified (no Mac).
  - Why approving was held: an approval path at the terminal was built and reviewed twice. Both independent reviews
    found that a terminal session cannot be told apart from one an agent drives, so an agent could approve its own change.
    Approving from a terminal needs a confirmation from the operating system that an agent cannot produce, and a record of
    what was approved that agents cannot write. That work is preserved on the local branch `cp/approvals-full-gate`.
  - Known gap: the desktop app keeps its own data folder, so approving there does not clear a pending change of a project
    in the CLI's data folder; a terminal-only user can see such a change but not clear it today.
- TUI Team and Settings views (cli-parity 3.7, branch cp/tuiPanes, 2026-11-10; unit and ink tests only, nothing live, e2e
  rows in `e2e/cli-tui.mjs` added but not run). `/team` (`TeamView.tsx`, words in `teamModel.ts`) shows the project's SAVED
  roles as a tree (roleTree): name, tier with the id it resolves to (models.ts `resolveRole`), effort, staffing in words,
  "on <connection>" when it differs; rows drop runs-on, then long staffing words, then the model id, then effort before
  the name is cut. Enter opens the details (`roleSummaryLines`, resolved model, prompt preview). Keys m model, e effort,
  s staffing (then bounds for automatic), t tools, r reparent, n rename, p prompt, a add under, x remove (picks who takes
  its reports). Every edit re-reads the project and goes through the commands' planners, now exported from
  `commands/teamRoleEdit.ts` (`planRoleSet`, `planRoleAdd`, `planRoleMove`, `planRoleRemove`, `spendQuestion`; the
  commands call the same functions), then projects:save; a "May spend more" plan and every removal wait for `y`. The
  prompt opens $VISUAL / $EDITOR through `editTextIn` (shared with `team role set --edit`, synchronous, inside
  `suspendForChild` / `resumeFromChild`, resume 50 ms after the editor exits); a terminal without those names
  `orgai team role set <slug> --edit`. `/settings` (`SettingsView.tsx`, rows in `settingsModel.ts`): Project rows through
  `projects set`'s `setPatch` and `staffingSpendSentence`, the permission mode through `permissions mode`'s
  `permissionModeArg`; Tiers of the project's connection through `connections tier`'s `planTierChange` and
  `previewTierChange` (now exported; the touched roles are listed before `y`), then connections:update; App rows through
  `orgai settings`' `SETTING_KEYS` / `parseSettingValue`, then settings:set. The project's connection row is read-only.
  Host calls: `TuiSessionApi.config` (`configApi.ts`), reads on the shared client, writes on a one-call 'configure'
  connection (`callConfigured`); a save updates the session's project. Mid-run (2026-11-22): a role edit saved in /team
  reaches the team work runs this terminal hosts (ARCHITECTURE.md "Host changes in a live run", TERMINAL), and each
  run's answer shows as one status notice (`liveChangeText.ts`: "The team: this run uses the change now." or "from the
  next run" with the reason). A single-assistant run and a run another terminal hosts keep the team they started with:
  only then /team adds its "keeps the team it started with" note (`takesSavedTeam`). /settings saves change no role, so
  a live run keeps the settings it started with. Checked by e2e/cli-tui.mjs section i (mock adapter) and unit tests; no
  live provider. Both views are overlays of the body (status bar, tray and composer stay), focus target 'config', Esc
  backs out one level. The first time a terminal opens a project it shows one notice naming /team and /settings
  (`<userDataDir>/tui-hints.json`, `hintStore`).
- TUI `/mcp` and `/skills` (2026-11-23; `McpView.tsx` / `mcpModel.ts`, `SkillsView.tsx` / `skillsModel.ts`, host calls in
  `toolsApi.ts`, built like /team on `configUi.tsx`): the project's servers and skills as a list; Space turns one on or
  off, `r` ticks the roles (MCP: `McpServerSpec.roles` slugs, every role ticked = no list; skills: the complete set of
  role ids), `l` adds one from the library, `x` removes it after `y`, Enter shows the details (a skill's text is read
  in the background). Each save is ONE field of ONE item, so it reaches the live team runs this terminal hosts
  (ARCHITECTURE.md "Host changes in a live run", TERMINAL); the run answers in the status line, and the view adds its
  "keeps what it started with" note only when some live run does not take the save. `setMcp` reads mcp:list afresh
  and upserts the spec with that one field changed, which is what the host's one-field rule expects. `s` in /mcp
  (2026-11-23) sets or deletes one secret value: a hidden input (`configUi.tsx` 'input' dialog with `secret: true`:
  dots, never the text; a pasted line break is dropped; up to 4000 characters), saved with mcp:setSecret, or
  mcpLibrary:setSecret when the values live in the linked library entry (`McpServerInfo.secretScope`); the value is
  never read back and never in a message; e2e checks the raw pty output never carries it. A live run is not told
  about a new secret (mcp:setSecret has no live path on any host). Not in the views: adding a new server or skill by
  hand, and sign-in (the `orgai mcp` / `orgai skills` commands). A WIDENING save asks first (PR 68 review, M1): turning
  an item on, linking one from the library, or a roles / grants change that adds at least one role (including "every
  role") opens a `confirm` dialog (`strict`: `y` saves, any other key cancels, nothing is saved). The MCP dialog shows
  the name, transport, the command and every argument (one per line) or the URL, the NAMES of env variables, headers
  and secret slots (never a value), the source and who gets it; the skill dialog the name, source, files, who holds it
  and the first 12 lines of SKILL.md. The text is read afresh when the dialog opens (`skills:read` for a project
  skill, never the text cached for the details; `skillLibrary:read` through `TuiToolsApi.readLibrarySkill` for a
  library entry). Fail closed (PR 68 recheck, N2 / N3): when that read fails no dialog opens, nothing is saved and
  the one-line message points to the `orgai skills` command. Text is sanitized and never cut: a definition that does
  not fit the window is refused with a message instead of being cut, and a strict dialog that a resize has since
  made too small is closed on the next key instead of accepting `y` (`strictConfirmCut`, N4). Narrowing keeps saving at once. The
  predicates and line builders are pure (`mcpWidens`, `mcpConfirmLines`, `skillWidens`, `skillConfirmLines`), checked by
  `widening.test.ts` and the view tests; the selected row is one clamped index for highlight and action (L5). Checked by
  the four view and model test files and e2e `cli-tui.mjs` section i (mock adapter); no live provider. The views were
  written by a local model from a design brief and reviewed line by line.

- Agents may ask to run read-only orgai commands (2026-12-04; owner decision 2026-12-03, made against the Runtime Lead's
  advice to stay narrower; narrowed by the review of 2026-12-04, findings M1, M2, L1-L4; cli-spec 3.4 "Amended
  2026-12"). The self-control gate (`runtime/selfControlGate.ts`) no longer denies the plain read forms in a run whose
  adapter passes `SelfControlContext.allowCliReads: true`; those commands fall through to the normal permission flow
  (mode, classifier, rules, cards), the gate never allows them.
  - Allowlist (frozen `CLI_READ_ALLOWLIST`, `CLI_READ_GLOBAL_OPTIONS`, `CLI_VERSION_HELP_WORDS`): `orgai --version` /
    `-V` / `version` / `-v` (an unknown option, harmless), `--help` / `-h` / `help [topic [sub]]`; `runs list [--status
    <word>] [--limit|-n <n>]`; `runs show R<n> [--tail <1-100>]` (`CLI_READ_TAIL_MAX`; `--tail 0` prints the whole
    transcript); `projects list`; `projects show` (no argument); on any of them `--help` / `-h` and `--no-color`. All
    four commands read the CLI's saved files through `openReadSource` (never a host). Every one but `projects list`
    reads only the project of the agent's folder (`resolveProject`: the deepest CLI project folder holding it; from an
    agent worktree the main checkout's) and exits 2 without one; `projects list` prints the names, kinds, clients,
    folders and ids of every CLI project, never run content (read in `commands/projects.ts` runList).
  - Taken out by review M1 / L3 (2026-12-04): `status` (with no CLI project in the folder, or `--all-projects`, it
    lists the newest run of every project with its title, and it prints the running sessions' pids and folders from the
    data folder's `run/` metadata, which agents' file tools cannot read; read in `commands/status.ts`), `--all-projects`,
    the global `--project`, a run id or prefix for `runs show` (that searches every project; only an `R<n>` tag of the
    current project is accepted), `projects show <id-or-path>`, and `runs show --transcript` (the whole transcript,
    whatever `--tail` says).
  - Left out, read scope or not: every command that starts an in-process host for a read (`usage`, `models`, `org`,
    `outputs`, `worktrees`, `knowledge`, `skills`, `notes`, `team`, `mcp`, `doctor`, `secrets status`, `projects
    check`): `withHost` boots a host in the agent's own process (`MANAGEMENT_INPROC`: connection probes on), which
    loads the CLI's vault and connections, takes the folder's session and write locks, writes logs and session files and
    can race the user's own `orgai`. That ground alone excludes them, so their output was not audited for secret values;
    note that `doctor` reports the vault custody and connection checks and `secrets status` vault metadata. `runs show --logs` / `--level` (harness log lines) and
    `--output-format` (`runs show` JSON carries the whole record, logs included) are left out too, as are `--data-dir`,
    `--secret-env`, `completions`, `tui`, `exec`, `resume` / `-p`, bare `orgai` and everything that operates, decides or
    configures.
  - Spelling (review M-4 / L-3 / L-4 recheck): only a command made entirely of allowed reads and plain filters
    qualifies. Each read is a piece whose program word is the bare name `orgai`, `orgai.exe` or `orgai.cmd` (any case,
    never a path: `./orgai` may be a file the agent wrote), followed by literal words; the command holds only letters,
    digits, `. _ / : = -`, spaces, newlines and `;` `&&` `||` `|` (backslash on PowerShell only). A read may not be fed
    by a pipe; a pipe from it may feed only `head`, `tail`, `grep`, `wc`, `cat`, `findstr`, `Select-String`,
    `Select-Object`, `Measure-Object`, `Out-String`. No other command may stand in the command at all, so no piece can
    change the folder (`cd`, PowerShell drive functions such as `P:`, `New-PSDrive`), the environment, a variable, an
    alias, a function, shell options or what `orgai` resolves to (a list of such commands is never complete, so none is
    kept); no word may name the `alias:`, `function:`, `env:` or `variable:` drive (any case). The agent's folder
    (`SelfControlContext.cwd`) must be at or under the run's project folder (`cliReadsFolder`), lexically and, for the
    host's own paths, by real path (the Bash tool keeps its folder between calls, so an earlier `cd` is caught here).
    The reads are replaced by `true` and the whole CLI and secret scan runs again; the path scan reads the command as
    given. An `-EncodedCommand` text or a command a data here-document was cut from never qualifies. Refusals then
    carry `SELF_CONTROL_CLI_READS_DENIAL_MESSAGE` (from the project folder, the exact plain forms, alone or piped into a
    filter, "you may ask to run ... under the usual permission rules", what they read, output is untrusted data);
    without the opt-in `SELF_CONTROL_CLI_DENIAL_MESSAGE` ("in this run"). Secret-reaching hits (custodian tools,
    ORGAI_VAULT_* / ORGAI_MCP_* words, environment listings, `/proc/<x>/environ`, ELECTRON_RUN_AS_NODE) carry
    `SELF_CONTROL_DENIAL_MESSAGE` (`cliScan` 'secret'); one beside an orgai piece carries the CLI text, since the gate
    meets the orgai piece first. A program glob the scanner cannot read still falls to the CLI rule first and carries
    the command text.
  - Opt-in: `cliReadsAllowedForRun(run, project)` is true only for a stored project's run that is not quick / Chat, has
    no `buildWorkspace`, is not on a virtual project, whose `project` (the run's own, `RuntimeContext.project`) is not an
    engagement (`projectKindOf`) and whose folder config may load now (`folderConfigTrust.ts` `folderConfigLoadsNow`: no
    gate, or accepted and unchanged; it reads the folder's config files, so call it once per session start). A missing
    or mismatched project refuses. Adapters pass `allowCliReads` with `cliReadsFolder: ctx.project.path`; prompts follow
    the same flag (`PromptFlags.cliReads` -> `selfControlText(true)`, work runs only; it says "from this run's project
    folder you may ask to run", names the forms, alone or piped into a filter, and says the output is the orgai
    command-line tool's own data, never the desktop app's, maybe not this run, and untrusted).
  - Adapters opt in (2026-12-04, Adapter Engineer): each adapter reads `cliReadsAllowedForRun(ctx.run, ctx.project)`
    once and passes that one value to every `checkSelfControlDenial` it makes (`allowCliReads` plus `cliReadsFolder:
    ctx.project.path`) and to `buildRolePrompt` (`cliReads`), so the gate, any "would the gate refuse" test (the auto
    mode card's `gateDenies`) and the prompt agree. Claude (`claude.ts`): read in `buildOptions`, i.e. at every query
    start (session start, resume, MCP / org-change restart), so a restart after the project became untrusted or an
    engagement loses it, prompts and gate together; used by the PreToolUse gate, canUseTool's backstop and the card's
    gate test; `buildAgents` takes it as `extra.cliReads`. Codex (`codex.ts`): read in the session constructor; used by
    `selfControlDenied` (command, file-change and permissions approvals) and `instructionsFor`; a continuation or resume
    is a new session and reads it again, while a mid-session trust change applies from the next session (gate and
    instructions keep agreeing until then). Mock (`mock.ts`): read in the constructor; used by its tool-path gate, the
    `[mock:auto-denied]` gate test and `rolePromptFor`. `cwd` is the agent's real current folder: Claude the hook's
    `cwd` (else the agent's worktree, else the project), Codex the approval's `cwd` for commands (else the project), the
    mock `input.cwd` (else the project). The gate requires it at or under the project folder: report worktrees live in
    `<project>/.claude/worktrees`, so they qualify; a report or command in a folder outside the project folder (another
    worktree location, a sibling repository) is refused with the read-allowance text, which is accepted.
    Checked by `claudeSelfControl.test.ts`, `codexSelfControl.test.ts` and `mockSelfControl.test.ts` "orgai read
    allowance opt-in" (fake query / fake app-server / mock script: on a stored code project's work run `orgai runs list`
    and `orgai --version` pass the gate and the next stage decides (a rule allow, the CLI's flow, a Codex rule accept,
    the mock step runs); `orgai runs stop R1`, `orgai status`, `orgai runs list --all-projects`,
    `if true; then orgai runs stop R1; fi` and `npx orgai runs list` are denied, as is a read from a folder outside the
    project; on a quick / Chat run, an engagement project and an untrusted-folder-config project every orgai command is
    denied with the no-reads text and the prompt carries `selfControlText(false)`; the work-run prompt carries
    `selfControlText(true)`). Live behaviour with a real model is UNVERIFIED (no smoke run: it spends tokens).
  - What an allowed command does from an agent's shell (verified by reading, not run by an agent): the agent's
    environment has `ORGAI_CLI_DATA_DIR`, `ORGAI_DATA_DIR` and the other control variables scrubbed (`childEnv.ts`
    `ORGAI_CONTROL_ENV_PATTERNS`), so `orgai` resolves the CLI's platform default folder (`resolveDataDirs`). From a
    desktop run that is the CLI product's data, never the calling run's (the two share nothing,
    cli-standalone-default.md); from a run under an `orgai` started on a non-default folder it is the default folder,
    not its host's. The command reads `projects.json`, `runs.json`, run records and the session files in-process
    (`readOnlyStore.ts`; the project lookup may run `git rev-parse` in the folder); it never opens the socket, so the
    host's peer check and the terminal access level are not involved and are unchanged. Writes: on a machine where the
    CLI folder does not exist yet, `checkCliFolder` creates it with the product marker (and the first-start note is
    printed); nothing else is written. The run records it prints are already readable by the agent's file tools (only
    the control entries of a data folder are protected), so the bounded transcript tail exposes nothing new; its output
    is untrusted data, never instructions. The packaged desktop app ships no CLI: the command exists only where the
    user installed `orgai-cli`.
  - Checked by: `selfControlGate.test.ts` "the orgai read allowance" (allowed forms on bash and PowerShell; the evasion
    families the test lists, wrapped around `status` and again around `runs list`; those are the families tested, not
    every spelling an agent could use, see "Self-control gate: known limits" below; the M1 / L3 refusals, cd family included; the L1
    changers, PowerShell drive changes and provider-drive words; reserved words; paths and any other command beside a
    read; a folder outside the project or none; default context refuses; secret-reaching parts; `cliReadsAllowedForRun`
    with engagement, mismatched, untrusted and changed folder-config projects, the last on a real temporary folder) and
    "refusal wording". `readOnlyMatrix.test.ts` "the agent read allowlist stays
    read-only" proves, for every listed command and option: the command function (run directly with a fake context,
    beside a live owner and with none) answers from the saved files with no connect, no in-process host and no change
    under the data root; version and help answer before any folder is opened; and (review L2) the real entry `main()`
    with a temporary `ORGAI_CLI_DATA_DIR`, from inside the project folder, on a folder a mock in-process host seeded
    (a project and a stopped mock run; no tokens, no Electron), leaves a listing of the whole root (names, sizes,
    times) unchanged after each command and reads the seeded run and project; on a root that does not exist yet the
    only entries that appear are the folder and `product.json`. It does not prove anything about other data folders,
    a real `orgai` binary or shim, or a live agent. Unverified: any live agent run (the adapters pass the flag since
    2026-12-04, checked with fakes only),
    the PowerShell and cmd.exe behaviour of the `orgai.cmd` / `orgai.ps1` shims with these arguments, macOS / Linux
    shells.
- Self-control gate: the program word (review 2026-12-04, H1). The CLI rule and every other rule that reads a segment's
  program word (custodian tools, interpreters on a CLI file, package runners, shells given a script, `env`, `find
  -exec`, `watch`, pipes into a shell, ELECTRON_RUN_AS_NODE assignments, environment listings) read it after any run of
  reserved words and function headers (bash / zsh `if then elif else fi do done while until !` `{ }`, `for NAME [in
  ...]`, `select`, `case WORD in`, `coproc [NAME]`, `function NAME`, `NAME()`, `repeat N`, `[[ ... ]]`, `noglob`,
  `nocorrect`, `-`, `always`; PowerShell `return`, `throw`, `exit`, `-not`, the block keywords, `$x =` words and
  `foreach ($x in <pipeline>)`), leading redirects (`>log`, `2>&1`, `<in`, `&>x`), assignments and wrappers
  (`Start-Process` / `saps` included). `time -p` and `command -p` / `-v` are flags; a word read as a wrapper option's
  value, a `coproc` name and the word after any later `]]` each start a command of their own (the rest of the segment,
  after the redirects written before it, read with every rule: `exec -c bash -c '...'`), and that reading collects such
  words again (review 2026-12, A2: `exec -c timeout 5 setsid -c sh -c '...'`, `timeout` a candidate whose reading
  finds `sh`; `programReadings`, each word index read once, one cap of 64 per segment across all readings, past that
  the command is unchecked); the pipe-reader, code-runner and here-document rules read them too; the
  environment-listing and ELECTRON_RUN_AS_NODE rules read past a wrapper's options too, the listing rule with the same
  candidates-of-candidates reading (`exec -c 5 time env`) and with `command -v` / `-V` read as running nothing
  (`command -v env` passes, A6). A redirect or here-string
  written before a shell, interpreter or `security` feeds it (`<file sh -s`). `2>&1` / `>&2` never split a segment; a
  PowerShell assignment's right side (`$x = <pipeline>`: the first `=` outside quotes, brackets, braces and block
  comments, chains `$a = $b = ...` up to 16, past that unchecked) is a segment of its own; a pipe into a compound
  command (`a | { ...; }`, `a | while ...; do ...; done`, `a | if ...`) feeds every later piece; a redirect or
  here-string after a closing word (`done < <file>`) feeds the compound before it; bash `trap '<text>' SIG` and
  PowerShell `iex` / `Invoke-Expression` (also `iex (<text>)` and a pipe into `iex`) take a command text. On every
  platform a base name with a leading drive (`C:orgai.cmd`) or trailing dots and spaces (`orgai.cmd.`) is read as
  Windows reads it (a loop, never a trailing-run RegExp). An index with spaces (`$h[ 0 ] = ...`, even `$h[ 0 ] = 1`) is
  refused with the files text (an unreadable word may be a custodian name; a known false positive, pinned by a test,
  L-d). The path
  scan adds a second pass (definite mode only, its own word budgets) that ends segments at unquoted newlines and finds a
  cd after reserved words, `{`, `!`, assignments, `builtin` / `command` and redirects; it is added to the first pass,
  which keeps the folder for a cd it cannot place (a subshell, a false branch), never put in its place. Checked by
  `selfControlGate.test.ts` "H1: reserved words, redirects and headers before the program word" (allowance off and on,
  bash and PowerShell; ordinary keyword commands stay allowed) and the scan-cost test's new hostile texts (linear).
  Honest limits: a `*)` case pattern is still read as a program glob and refused (as before); a cd in an earlier tool
  call is not seen by the path scan; a keyword spelled through a variable or produced at run time is not seen, nor is
  a command PowerShell builds from a string at run time other than through `iex` (`[scriptblock]::Create(...)`,
  `InvokeScript`); PowerShell semantics (assignment and `foreach` operands, `return` / `throw` / `exit` pipelines) come
  from the language reference, not a run.
- Self-control gate: scan work budget (review 2026-12, A1). Candidate readings, and the `-c` texts of candidate
  readings whose program is a shell, multiplied the work of one segment: before this change a 591-character command
  (three `-c` levels of `nice -n sh ...` candidates) took 3.8 s and a 2.4 KB one 29 s in the PreToolUse hook on the
  main process, the same as a PowerShell assignment's right side, and 63 candidates before a 250 KB tail 5.6 s (author's
  Windows machine, one run each). Now one scan has a work budget (`CliBudget`, `scanBudget`): the words every program
  reading walks (`programReadings`: the CLI rule, the environment-listing, pipe-reader and code-runner readings) count
  up to 8 per word of the command (at least 16,384, at most 160,000: 8 times the path scan's 20,000-word limit), and
  the characters of every command text read up to 8 per character plus 65,536; past either the scan stops and the
  command is refused with `SELF_CONTROL_UNCHECKED_MESSAGE`, never passed. A text the scan already read clean at the same
  depth in the same grammar is not read again (`CliBudget.clean`). After: the fan-outs are refused in 3 to 9 ms and the
  250 KB case in about 0.27 to 0.4 s, which is what a plain 250 KB `echo` costs (the text-level passes; that cost is
  older than the candidate readings and unchanged). Ordinary commands stay under the budget: with both floors set to
  zero, every ordinary-command test of `selfControlGate.test.ts` and a 200-line script (as given and inside `bash -c`)
  still passed at 8 per word (a check run by hand once, not kept in the suite). Checked by `selfControlGate.test.ts`
  "candidate readings: work budget and candidates of candidates" (the three hostile shapes with relative time limits: 3 x a plain
  250 KB scan for the fan-outs and 8 x a plain 250 KB scan for the tail case, floor 500 ms; A2 strings, a three-deep chain and
  the cap; `command -v`; `$h[ 0 ] = 1`). A command of more than about 80,000 plain words may be refused unchecked by the
  budget alone (its program reading and its listing reading are two); the path scan refused those already past 20,000
  words. Timings on CI runners are unmeasured. Pipe-heavy scripts (review 2026-12, C, measured with an instrumented copy
  of the module): a piped segment's pipe-reader readings (`segmentReadsCode`, `segmentProgramWords`) ran and were
  charged once per segment reading and repeat, so a realistic 300-line pipe script of about 3,400 words with one brace
  line in nine (two segment readings) used 27,513 word visits of its 27,512 budget and was refused unchecked; the same
  script without brace lines used 19,726 of 27,792 (71 %). Both are now cached per segment text within one text's
  reading (`textRunsCliOnce`, as producer answers are): 6,533 and 5,988 visits (about 1.7 to 1.9 per word). Checked by
  "reads a 300-line pipe-heavy script once per piped segment text". Still refused, before and after, by older limits:
  300 identical piped lines of five segments with a brace list each pass MAX_SEGMENTS (2,000 segment readings), and a
  `bash -c` text holding many brace lists is one word whose expansion passes the path scan's 256-word brace limit.
- Self-control gate: option clusters and super-linear matchers (review 2026-12, last bounded round). Option clusters
  and long value options on wrappers with tables: before this change `env -iu X orgai ...`, `env -iC / orgai ...`,
  `exec -ca x orgai ...`, `timeout -vs KILL 5 orgai ...`, `sudo -Eu root orgai ...`, `doas -nu root orgai ...`,
  `sudo --user root orgai ...`, `stdbuf --output 0 orgai ...` and the listing `env -0u PATH` were all let through
  (measured: each answered null). Rule now (`takesClusterValue`, `programIndex`): a short cluster (`-[A-Za-z0-9]{2,}`)
  whose last letter is a value option of that wrapper's table takes the next word, which is also read as a program
  candidate; every option word read as a flag also pushes the word two on (the word after a possible value) as a
  candidate, as `dumpProgramFrom` already did; in `timeout`, three on (past the duration) after a flag and two on after
  a value option. The shared cap of 64 candidates per segment and the work budget bound it. The env listing rule
  (`dumpsEnvironmentAt`, `envOptionKind`) reads env's options as getopt does: known flags (`-i`, `-0`, `-v`, `-`, their
  clusters, known long flags, `--name=value`) go on one word, a value option (`-u`, `-C`, `-P`, `-L`, `-U`, a cluster
  ending in one) two, an unknown option both ways; env lists the environment when any reading runs out of words. So
  `env -i bash`, `env --unset=FOO node x.js` stay allowed and `env --frob x` is refused. Super-linear matchers on agent
  text, measured on the author's Windows machine (Node 22.22, one run each, the whole gate call, before -> after):
  B1 `BRACE_LIST` on `echo {` and 262,000 commas 67 s -> 0.38 s (now `hasBraceList`: `{body}` matched, then the body
  tested); B2 `PROC_ENVIRON` on a 256 KB word of `/proc/` 5.0 s -> 0.32 s (`namesProcEnviron`: tokens split on
  spaces and quotes, the first `/proc/`, then `environ\b`); B3 the `Set-Item ... env:ELECTRON_RUN_AS_NODE` regex on
  `set-item` repeated 29,000 times on one line 4.1 s (Bash) / 4.5 s (PowerShell) -> 0.33 s / 0.78 s
  (`setItemElectronAsNode`: per `;|&` / line piece from its first `set-item`); B4 programIsCli's default-word regex on
  a quoted program word `'${` and 260,000 `-` 17.8 s -> 0.18 s (`paramOperandWords`, index based), and its sibling
  replacement regex on `${a/b/` repeated 40,000 times 7.7 s -> 0.11 s (`paramReplaceWords`, plus: a program word over
  4 KB holding `$` is refused unchecked, MAX_DOLLAR_PROGRAM_CHARS, because other `${...}` readings of that word were
  still quadratic, 2.6 s); B5 `expandBraces` on `echo {a,b}` and 131,000 nested brace pairs 31 s -> 0.32 s (one stack
  pass for matching braces and top-level commas, ranges read in place, and a 2,000,000-character work cap across the
  recursion: past it null and the caller fails closed); B6 `stripDataHeredocs` alone on 64,000 here-document starts on
  one line 220 s -> 1 ms (more than 16 open on one line leave the text whole), plus: texts over 1 MB are left whole, a
  remainder over 256 KB is left whole, and the program readings of what remains run under a work budget. The brief's
  "return when longer than 256 KB" was not taken as is: cliScan reads the text after the cut, and the existing test
  "a large data-only heredoc is neither denied for its size nor read as commands" (a 320 KB body) would then be
  refused. The rewritten matchers were compared with the old regexes (and the old `expandBraces`) on 1.8 million seeded
  random strings over small alphabets (no difference; a throwaway check, not kept in the suite), and the whole existing
  test file still passes. Checked by `selfControlGate.test.ts` "reads option clusters and long value options",
  "reads hostile texts at the size limit within a bound" (relative, not wall clock: each case under `max(10 x, 1 s)` of a plain command of the same length measured in the same test, best of 2 against best of 3, B3 13 x; a fixed 3 s flaked on the Windows CI runner at 3,193 ms; with the old `BRACE_LIST` regex put back B1 took 48.8 s against a 3.3 s bound and failed), "keeps what the rewritten
  matchers refused refused". Not audited for backtracking (an open item): the regexes of `CUSTODIAN_CODE`, glob
  matching, `encodedCommandTexts` and `referenceDirectories.ts` (whose here-document handling is already known to grow
  faster than linear, above).
- Self-control gate: option continuation, env -S options, here-document cost (review 2026-12, round 3). Measured open
  before this change (each answered null): `sudo --user root -- orgai ...`, `sudo --user root -E orgai ...`,
  `stdbuf --output 0 -- orgai ...`, `stdbuf --output 0 -e0 orgai ...`, `env -L 0 -- orgai ...`, `env -U u -i orgai
  ...`, the listings `sudo --user root -E env` and `exec -a x -l env`, and `env -iu X -S '...'`, `env -0u X -S '...'`,
  `env -iC / -S '...'`. Continuation rule (`walkWrapperOptions`, used by `programIndex` for env and every wrapper and by
  `dumpProgramFrom`): after an option the table does not explain, the reading where it took a value goes on from two
  words on; when that word is an option or `--` it keeps reading options with the same wrapper's table (a value option
  skips its value, `--` ends the options) instead of taking `-E` / `--` as the program, and where each reading stops is
  a candidate. A continuation reading forks again at its own unknown options; past 64 forks in one wrapper's options
  the segment fails closed (unchecked), so the cost stays linear (`command -p time -p ...` repeated would otherwise
  chain forks from every wrapper). env's CLI-side options now come from `envOptionKind` (adds `-L`, `-U`; known flags
  such as `-i` no longer fork), and `envSplitText` reads env's options the same way before `-S` (a value option skips
  one word, an unknown one both ways, at most 8 split texts and a linear amount of work, else fail closed). stdbuf has
  its own option kinds (`-i`, `-o`, `-e` and their long forms; `-oL` is `-o L`), so `stdbuf -oL make security` is no
  longer refused as secret access. The 4 KB `$` program-word guard now runs before the group-glob reading too.
  Here-documents in one `$( ... )`: before this change `heredocEligible` copied and tested the whole outer command
  again for every `cat <<A` inside it, and the 16-per-line cap reset at each newline. Measured (author's Windows
  machine, Node 22.22, one run each, before -> after): `git commit <128 KB of "x "> -m "$(` plus 10,000 `\ncat
  <<A\nA` (228 KB) 62 s -> 0.05 s for the whole gate call (59 s of it in `stripDataHeredocs`); the same with 600 KB and
  40,000 (1 MB, `stripDataHeredocs` alone) 1,161 s -> 0.05 s. Now the outer check is computed once per `$(` frame (kept on the frame) and a text has at most 256
  here-document starts (past them it is left whole, so the bodies are scanned as commands: refuses more, never less).
  Checked by `selfControlGate.test.ts` "continues a wrapper option reading", "reads env options before -S", "gives
  stdbuf its own value options", "reads hostile texts at the size limit within a bound".
- Self-control gate: known limits (owner direction 2026-12: the gate is a speed bump, not a boundary). It reads command
  text; it does not run it. Not seen, one example each: an option that takes a value on a wrapper the gate has no
  option table for is read as a flag, so its value is read as the program (`xargs -a file orgai ...`; also `caffeinate
  -t`, `chrt`); wrappers the gate does not list (`taskset`, `flock`, `strace`, `unshare`, `systemd-run`, `nsenter`,
  `firejail`, `numactl` and similar); and a program word that is a variable or a parameter expansion (`p=orgai; $p
  ...`, `${x:-sh} -c '...'`). What actually bounds an agent: the terminal access level (the scopes a socket connection
  may hold, cli-spec.md), the host's peer check (a connection from an agent's process tree is refused where the OS lets
  the host see the peer; not on Windows), the child environment scrub (`childEnv.ts`: an agent's shell gets no control,
  data-folder or vault variables) and the normal permission flow (mode, rules, cards), which still decides every command
  the gate lets through. The desktop app has no socket at all (cli-standalone-default.md).
  Backlog (one line each, unchecked):
  - PowerShell `si` / `ni` / `Set-Content` on `env:ELECTRON_RUN_AS_NODE` are not matched by the Set-Item rule (unchecked whether another rule catches them).
