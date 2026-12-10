# Project features

Agent import, run outputs, team files, practice kit, repository clone, folder config trust. Moved out of CLAUDE.md on 2026-11-07; see CLAUDE.md for the index.

## Main

- Agent import (`src/main/setup/import/`, `AgentImportService` in `importer.ts`): `projects:scanAgents` (never
  rejects), `projects:previewImport`, `projects:applyImport` (returns `previousRoles` for Undo), `projects:exportOrg`
  (`.orgai/org.json`, format `orgai.org/1`), `ProjectCreateInput.importAgents` and the `ProjectPathCheck` extras
  (`agentSources`, `instructionFiles`, `existingProjectId/Name`). Sources: OrgAI export, Claude Code, opencode, Codex,
  Copilot, Gemini CLI, Kiro, Roo; AGENTS.md/CLAUDE.md-style files are listed, never roles. Models map to the project's
  connection (`model.ts`, `importTierForModel` in defaults.ts: kept, tier, or 'everyday' default). Preview and apply
  re-scan the stored project's folder (the renderer sends choices, at most 200, never roles); apply requires the
  preview's `digest` (`AgentImportApplyInput`) and refuses a missing or stale one. Items carry the whole `prompt` and
  `elevatedTools` (Bash, Edit, Write, NotebookEdit, 'canSpawn') for the UI to show. A definition with no tool list
  gets read-only Read, Glob, Grep; a 'replace' keeps the old role's MCP grants with a "Keeps MCP access" note.
  The repo is untrusted: absolute roots, realpath-confined regular files outside .git only, no process or network,
  4,000-char YAML lines and linear parser regexes (timing-tested), hard caps (see ARCHITECTURE.md
  Conventions). Every parser is verified only by fixtures written from the docs, not by files the other harnesses
  produced; Copilot, Gemini, Kiro and Roo are best-effort. No renderer code uses it yet.
- Run outputs (`src/main/outputs/`, `createOutputsService(dataDir)`, `outputs:*` IPC, `OUTPUTS_IPC`, `window.orgai.outputs`, `onOutputsChanged`, RunEvent `output.created`; ARCHITECTURE.md "Run outputs"): harness tools `produce_output` (docx from a Markdown subset, xlsx with strings never formulas, mermaid / markdown / text / csv / json / svg; written to `<project>/outputs/`) and `register_output` (a file the agent wrote, inside the project or an allowed folder, regular file, no link, kind must match the extension), every role, work runs of stored projects only (never quick, build sessions, setup-like or virtual), 200 per run, no permission card (owner decision, ARCHITECTURE.md Conventions). Index `<data>/projects/<id>/outputs.json`. Previews in main never ship HTML (`OutputPreview`); mammoth always `externalFileAccess: false`; zip guard plus per-entry inflate verification before mammoth / exceljs; docx stops at `DOCX_PREVIEW_MAX_XML_BYTES` (3 MB), xlsx at `XLSX_PREVIEW_MAX_XML_BYTES` (8 MB), xlsx over every non-image entry, docx over only the parts mammoth reads, no entry over 16 MB is read, docx images are read only for image/png|jpeg|gif|webp through a read-bytes budget, and previews run one at a time with at most 8 pending (ARCHITECTURE.md Risks). `outputs:open` opens only allowlisted extensions of the real file; reveal and saveAs re-check the path. Mock (outputs 2, `mockOutputs.test.ts` under the real RunManager and service): `[mock:outputs]` keeps its 5 outputs (e2e/outputs.mjs counts them); `[mock:outputs-all]` adds a 5-slide pptx, report.csv, config.json, logo.svg and the mermaid "Large system map" (80 nodes), "Sequence" and "Broken diagram" (12 in all); `[mock:outputs-v2]` in a later run rewrites the docx, xlsx, deck, Architecture diagram and report.csv under the same names (each version 2); and on any default-script work run a message or prompt with OrgAI's "The user wrote (request rev_...):" line makes the root read_output the named output and produce_output it at the same file name with a visible change (`[mock:outputs-revise]` names that behaviour; no prompt marker; peer messages never trigger it). Verified by unit tests only (junction on Windows, hostile svg / HTML / zips, xlsx read back); no live run, no renderer, no mock script yet, macOS and Linux paths unverified.
  - Outputs 2, Phase B (main only; spec `docs/design/outputs-2.md`, ARCHITECTURE.md "Run outputs"): an output is one file (case-folded real path); produce / register of an indexed path from any run adds a version (same digest: "No change; still version N"), an unindexed existing path or `separate: true` gets " (2)", `overwrite` is ignored, `.pptm` refused, old "(2)" outputs not merged. Index format 2 (format 1 read, v1 snapshot made lazily), snapshots / `notes.json` / `revisions.json` under `<data>/projects/<id>/outputs/<outputId>/`, caps 100 versions per output and 500 MB per project (v1, current and labelled never pruned; past the cap new versions are refused). Channels: versions, readSource, thumb, compare, notes, revisions, reviseOptions, deletePreview (read); noteAdd / noteUpdate / noteRemove, revise, watch / unwatch (operate); saveEdit, restore, update, forget, delete (configure; delete for every source, `expectedVersionCount`, OS trash through the injected `shell.trashItem` else unlink); saveImage (desktop only). saveEdit captures an outside change first and then answers `stale` unless `forceNew` (owner ruling); pptx is openable (owner ruling). Decks: no pptxgenjs (OQ4: unmaintained since 2025-06, network image fetches); produce_output kind 'pptx' with `deck` (SlideDeckInput) is written as hand-built PresentationML through jszip 3.10.2 (direct dependency), previews come from OrgAI's own `xmlLite.ts` tokenizer (no DTD or entities) behind the zip guard, as `OutputPreview` 'slides' (data only, `#rrggbb` colours, safe image data URLs charged per use). `read_output` (list / read / notes, fenced) lets agents read an output before revising; agents never write notes or revise requests. Revise is composed in main (`outputs/revise.ts`: the user's words marked, document text fenced) and goes only through RunManager send / continueRun / start. The watcher (`outputs/watch.ts`) polls lstat once a second only while something is watched, no `fs.watch`. Mock markers (`[mock:outputs]` extension, `[mock:outputs-v2]`, `[mock:outputs-revise]`) are not built yet (Adapter Engineer). Verified by unit tests with fakes, real temp dirs and hostile pptx fixtures only; unverified: PowerPoint opening a produced deck, real Office decks, `shell.trashItem`, the watcher with real editors, any live run, macOS and Linux.
- Team files (`src/main/teamFiles/`, `TeamFilesService`, `teamFiles:*` IPC, `TEAM_FILES_IPC`, `window.orgai.teamFiles`, `onTeamFilesChanged`; ARCHITECTURE.md "Team files"): a code project's team as files in its folder (`.orgai/team.json`, `agents/<slug>.md`, `skills/<name>/`, `mcp.json`) so git carries it. Project stays the cache that every reader uses; files win through a gate because the repo is untrusted. Pure parse, serialize, digest, gate, delta and project mapping are apart from disk, store and service. Digests cover parsed content, never bytes.
  - Every main-process save goes through `ProjectStore.save`'s hook and counts as approved: ingest first, then apply the delta to approved and to the disk doc (never the cache), so a pending change in a file survives. A hook failure never fails a save (`dirtyBefore`, retried at a check). `saveInternal` bypasses it. Folder checks happen at open (`teamFiles:status`, which also does the one first write), focus and run start.
  - The approval baseline (`<data>/projects/<id>/team-files/`, `approved.json` and the snapshots) is a self-control
    protected path (PR 47, `teamFiles/protection.ts`): agent file tools and shell commands that name a path at or under it
    are denied, for every current project id (re-read per check, both spellings) and the sibling product's existing
    projects. Checked by `protection.test.ts` and `bootstrap.test.ts` (unit, temp folders). Open limit: a copy or move
    into a parent folder (`<data>/projects/<id>/`) is not seen as touching it (cli-host.md, PR 47 bullet).
  - `gate.ts` is the one place that decides what needs approval (rules in ARCHITECTURE.md), and `TRIVIAL_TOOLS` / `isElevatedTool` the one tool list. Unknown tools are elevated. Never list a change the digest does not bind (`omittedChanges` refuses approve and create).
  - Never destructive: a missing or unreadable team is a problem and is never overwritten; a server gone from the files keeps its secrets and id (tombstones). Never for engagements, virtual projects or a project sharing another's folder (`offReason`). Never commit or push automatically (`commitPaths` on request only).
  - A live run takes only the items an approved change names (`setLive`, `overlayOwnItems`); pass `own` for servers and skills. Verified by unit tests, real git in temp repos and the mock; nothing on two real computers, macOS or Linux, and no renderer yet.
- Practice kit (`src/main/kit/`, `KitService`, `kit:*` IPC, `window.orgai.kit`; ARCHITECTURE.md "Practice kit"): library skills,
  library MCP servers, custom connector presets and team templates in one `*.orgai-kit.json` (`orgai.kit/1`, at most 50 MB).
  Secret values, OAuth state, tokens, `connectedAt`, `buildDigest` / built files, connector entries and ids never go in it;
  export leaves such items out with a note. Paths come only from main's save / open dialogs (`PickedPaths`; an export path
  is consumed by a successful export). Import is untrusted: items are rebuilt and validated (shell-injection skill bodies,
  hidden characters, pinned versions, preset rules, caps) and a bad item is refused alone. `kit:previewImport` gives the
  sha256 `digest` and per-item status (new / same / different / refused); `kit:applyImport` refuses a missing or stale digest
  and applies only the chosen items (add, replace, copy, skip). A replace of a server clears its stored secrets and sign-in;
  `needsSecrets` lists the slots to fill in. No undo, no renderer yet. Unit-tested only (`kit.test.ts`).
  Review fixes: export and import both refuse a server whose plain argument, env value, header value or address carries a
  credential (URL userinfo, key-shaped values, credential-like names incl. key / pat / dsn / private; pattern checks, not a
  guarantee), import adds the outside-source rules (https, no private address, `reviewTarget`, no run-changing slot names)
  to servers and preset variants (`connectorPresetsKitSave` too), templates are stored rebuilt from parsed roles and
  `KitPreviewItem.roles` shows prompts and elevated tools, skill paths use `safeKitRelPath`, skill export drops private-looking
  files, and an export target whose suffix was added here is refused when it exists (`kitExportTarget`).
- Repository clone (`src/main/repoClone.ts`, ARCHITECTURE.md "Start a project from a repository"; renderer: "From GitHub" under Renderer): `window.orgai.repos.parseSource / tools / clone / cancelClone`, `onRepoCloneProgress`. Mock (`ORGAI_MOCK=1`, local git only, no gh): `mock-org/with-agents` (.claude/agents, .claude/settings.json, .mcp.json, AGENTS.md), `mock-org/slow` (about 20 s, for cancel), `mock-org/missing`, `mock-org/private`, `mock-org/unreachable`, `mock-org/no-fork`, `mock-org/fork-clone-fails`, `mock-org/fork-exists`, `mock-org/fork-slow`, `mock-user/<anything>` (own repository on fork); env `ORGAI_MOCK_GH=missing|logged-out`, `ORGAI_MOCK_GIT=missing`. `gh auth status` reaches api.github.com (checked on gh 2.93.0 through a dead proxy: `state: 'error'`, login kept) and `--json hosts` always exits 0 (`{"hosts":{}}` when logged out, checked with an empty GH_CONFIG_DIR). Checked by unit tests, mock tests with real local git, and on Windows real git against 127.0.0.1 (closed port maps to "Could not reach"; cancel closes the helper's socket, so the taskkill tree kill works). Unverified: a real gh fork and gh's HTTP error wording, a real private clone, a real clone into a pre-created folder over a remote, POSIX process-group kill, macOS and Linux. Repository config is gated by folder config trust (next item); its review UI is not built yet, so a gated project cannot be accepted from the app.
- Folder config trust (`src/main/runtime/folderConfigTrust.ts`, types.ts section "Folder config trust", ARCHITECTURE.md "Folder config trust"; no renderer yet): `Project.folderConfigTrust` is main-written. projects:create sets `{ state: 'untrusted' }` on a code project whose folder holds anything from REPO_CONFIG_PATHS (a network path too); `saveFromRenderer` keeps the stored value and re-judges only when the path changes; junk fails closed. Absent = 'none': projects stored before this, and folders with no such config at creation, are NOT gated, and a config added to them later is not noticed. Engagements never get the field (they never load folder config). IPC `projects:folderConfig` (`FolderConfigReview`: `state`, `digest`, `files`, `commands`, `env`, `allowRules`, `mcpServers`, `otherSettings`, `truncated`, `unreviewable`) and `projects:setFolderConfigTrust` (`FolderConfigTrustInput { projectId, trust, digest }`, both directions refuse a missing or stale digest, accept refuses `unreviewable`), preload `window.orgai.folderConfig.review / setTrust`. Runs: `RuntimeContext.folderConfigLoads()` is RunManager's sticky latch (false for 'untrusted' / 'changed'; one warn per run; an edit mid-run flips it with a second warn; accepting mid-run does not), it re-hashes, so read it only when building a query. Off: Claude `settingSources: []`, Codex `projects={ "<path>" = { trust_level = "untrusted" } }` plus `project_doc_max_bytes=0`, imported rules left out of `allowedRules` / `savedRules`. Codex engagements and trust-restricted runs get that pin too; an accepted project is pinned "trusted". Digest: everything under 'runs-commands' and 'tools' paths (names, kinds, bytes, link targets, exec bit off Windows); regular instruction files and `.orgai/org.json` add nothing because setup and agents rewrite them, so they can change while trusted. Saved rules of a project with the field live in the data folder in every state (`projectRulesLocation`), so OrgAI never writes `settings.local.json` there; accept copies its readable rules across (`importedRules`), revoke removes them. `listRules` drops what `readableRule` refuses on EVERY project, legacy too (`allowRuleRefusal`: `isUnsafeAllowRule` alone passes `Bash(python:*)`), so a legacy project's old `Bash(npm:*)` or `Bash(python:*)` asks again and stays in the file; the rules panel cannot show it. Mock: `[mock:folder-config]` says "Folder config loaded." or "Folder config ignored.", then Bash `npm test` asks unless a loaded `.claude/settings.json` rule covers it; the clone fixture `mock-org/with-agents` drives it. Checked: unit tests with fake `query()` and a fake Codex server, the mock under the real RunManager (`folderConfigMock.test.ts`), and `scripts/probe-codex-trust.mjs` (token-free, real codex 0.166.0, Windows; starts no turn): the dotted `-c projects."<p>".trust_level=` form is ignored, the whole-table form works (with dots in the path, over a stale trusted entry in CODEX_HOME, for a worktree thread, in a subfolder), an unset cwd under danger-full-access writes trust to CODEX_HOME and loads the repo's model and mcp_servers, workspace-write on Windows does not, and project hooks list as `untrusted` even in a trusted folder so they did not run there. Source-read at rust-v0.166.0 only: workspace-write writing trust elsewhere, AGENTS.md skipped on explicit untrusted. UNVERIFIED live: that `settingSources: []` stops project hooks, env, CLAUDE.md, agents and skills, and whether settings `env` beats `options.env` (`scripts/smoke-folder-trust.mjs`, spends tokens, needs consent, never run); whether a running CLI hot-reloads settings.json mid-run; macOS and Linux.
- Commit activity (`projects:commitActivity`, `src/main/projects/commitActivity.ts`, `gitCommitTimes` in `runtime/worktrees.ts`): per-project commits for the last seven local days, desktop IPC only. A project folder is attacker-influenced content, so git here must never run anything the folder chooses, read elsewhere, reach a network or hang. Git runs as `git --no-pager -c core.fsmonitor=false -c core.hooksPath=<null device> -c core.pager=cat -c core.sshCommand=false -c core.askPass= -c log.showSignature=false -c gc.auto=0 -c maintenance.auto=false log --no-merges --no-show-signature --since=<local midnight 6 days ago, ISO UTC> --max-count=5000 --format=%ct HEAD --` (`commitTimesArgs`; the `--` keeps a working-tree file named HEAD from making the revision ambiguous), spawned without a shell with the git binary found by `gitExecutable`, stdin and stderr ignored, cwd the project folder. The complete environment (`readOnlyGitEnv`): the parent environment after `scrubControlEnv` with every inherited `GIT_*` variable dropped, plus exactly `GIT_DIR=<root>/.git`, `GIT_WORK_TREE=<root>`, `GIT_NO_LAZY_FETCH=1` (git 2.44+), `GIT_ALLOW_PROTOCOL=orgai-none` (a name no transport has, so no protocol is allowed whatever the repository's own `protocol.*.allow` says; this is what also stops a lazy fetch on git older than 2.44), `GIT_TERMINAL_PROMPT=0`, `GIT_OPTIONAL_LOCKS=0`, `GIT_PAGER=cat`, `GIT_NO_REPLACE_OBJECTS=1`. `GIT_CONFIG_NOSYSTEM` is deliberately not set: it discarded an administrator's system hardening and added no protection (the global and system config files are not repository content). It runs only when `<root>/.git` is a real directory (`hasPlainGitDir`: `lstat`, not a file, not a symlink or junction): a `.git` file (a `gitdir:` redirect, which on Windows could name a UNC path and leak NTLM credentials, and also every linked-worktree project) and a subfolder of another repository are `available: false`, and the pinned `GIT_DIR` means an empty or invalid `.git` directory fails instead of making git search upward into a parent repository. Pinning `GIT_DIR` skips git's `safe.directory` ownership check, which is why the environment and the `.git` check are the defence. The `-c` overrides are defence in depth: `git log` with a piped stdout reaches none of fsmonitor, pager or ssh, and no test shows them stopping anything. Kill: a 5 s timer, the 5000-line cap and a >1 KiB partial line stop git and its tree with `killProcessTree` (win32: `%SystemRoot%\System32\taskkill.exe /PID <pid> /T /F`, absolute path, argument array, no shell; POSIX: git is spawned `detached` and the process group is signalled; either falls back to killing the direct child), and the shutdown registry (`trackChildProcess`) gets a wrapper whose kill is the same tree kill. Cache: one in-flight promise per project key, reused while it is pending (a second call during a slow batch never queues git again, so the waiting list is bounded by the number of listed projects); the 60 s starts when a run settles. Folder trust is not git protection: `folderConfigLoadsNow` covers the folder's agent config (hooks, MCP, skills) and state `none` passes it, so a hostile `.git/config` is stopped only by the environment and the `.git` checks above. Any git failure, empty repository or missing folder is `available: false`. Verified by `commitActivity.test.ts` (Windows, git 2.47.0: fixed-clock bucketing at 23:59 / 00:00, a year-long sweep for DST, fake-git service limits, cache and the pending-run reuse with a slow fake git, the exact environment keys and the argument tail, and real temporary repositories with set commit dates, a merge, a non-repository, a missing folder, an empty repository, an untrusted folder, a tracked file named HEAD, a `.git` file with a `gitdir:` line, an empty `.git` directory inside a repository with commits, and a fake partial clone whose HEAD commit object is missing and whose promisor remote has `uploadpack` set to a program that writes a marker: the marker must not appear and the result is `available: false`, and with the two environment variables removed the marker does appear, each variable alone being enough on 2.47; plus the taskkill / group-signal argument tests and a real parent-with-grandchild tree that `killProcessTree` ends where `child.kill()` leaves the grandchild running). Unverified: macOS and Linux (the POSIX group kill is only tested through an injected signaller), the Git for Windows launcher chain (`git.exe` to `git-core` children) under `taskkill /T` on a slow `git log` (the real tree test uses Node processes), git older than 2.44 (`GIT_NO_LAZY_FETCH` unknown there; `GIT_ALLOW_PROTOCOL` is the claimed cover and was not run), very large repositories, and history with skewed commit dates (git's `--since` stops walking at the first too-old commit, so such a history can undercount). `hasPlainGitDir` also refuses a `.git/commondir` file and any `.git/objects/info/alternates` with a non-empty line (read capped at 64 KiB, a read error is a refusal), so a repository borrowing another's objects or a UNC store is `available: false`. Residual risk: `include.path` / `includeIf` in the repository's own config name paths git reads without a transport; they cannot be disabled with `-c` and are not blocked (read-only reads of attacker-named locations; on Windows a UNC path can still cause an SMB authentication attempt). Kill hardening: `killProcessTree` skips the tree kill for a child that already exited (`exitCode` / `signalCode` set, the pid may be reused) and on win32 falls back to `child.kill()` when taskkill exits non-zero (fake-spawn tests only). Open: the folder-trust scan (`folderConfigLoadsNow`) runs synchronously on the main process on a cold cache, up to 50 projects (L5, left as is).
- Team evolution spend gate (2026-11-12, review fix of contributor PR 50; ARCHITECTURE.md "Team evolution"): an evolve
  generation follows the team files gate's spend rule. `src/main/evolve/spend.ts` `spendRaisesOf` judges each role patch
  with `shared/roleSpend.ts` `settleSpend` for effort and staffing (one entry per held row, with its "may spend more"
  sentence), the model by `effectiveTier` before and after (settleSpend's `modelMayCostMore` compares only the `tier`
  fields, so `{ model: 'everyday', tier: 'deep' }` moved to deep would pass it; a model change with an unknown tier on
  either side is a raise), and a higher effective `maxConcurrentSubagents` as `teamFiles/gate.ts` does. Raises apply only with
  `EvolveApplyInput.allowSpendRaise`, which the host honours only with `expectedFingerprint` (args and service both
  refuse it without); anything else holds them (`holdSpendRaises`: stripped, re-gated, rule 'spend_held',
  `heldSpendRaises`) and applies the rest. The post-run pass (`exec --evolve`, `org evolve loop`) never passes either, so
  it never raises spend. The CLI sets allowSpendRaise only after a person answered the terminal prompt that listed the
  raises; `--yes` never sets it. A reviewed hybrid plan is cached in the host's memory for 30 minutes (per project, 4
  plans, team unchanged) so applying it costs no second model call; another process (or a later one) refuses and calls
  nothing. A role holding a value only the user sets (tier top, effort xhigh / max, as its own or a staffing bound) is
  never resized (gate rule 'user_only_value'), because a rollback never restores such a value; a rollback that kept
  something says so in its reason, also when the post-run pass rolls a trial back. What evolve may still change without
  a person: on an unattended pass (and with `--yes`), lowering tier / effort / staffing bounds, prompt compression and
  the fixed file-scope block, safe read tools added, tools and skill grants removed with a finding, and the automatic
  promote / roll back of a trial (a rollback restores earlier values, including a tool some role still holds; since
  2026-11-25 one role per generation and no cut on a role with reports, see "trial rule 2" below);
  suggested skills are reported only (the host's skills port has no setEnabled, so they are dropped) and skill pruning
  is report-only. A refused or fully held apply still exits 0 (the JSON `applied` / `heldSpendRaises` say which). The
  CLI's interactive confirmation trusts a terminal on stdin (`manage.ts` `confirm`): a process that allocates a pty can
  answer it, which the same-user threat model accepts. Approval covers the raises the host finds at apply time for the
  reviewed fingerprint, not a digest of the sentences shown. The rule fails closed on unset values (contributor PR 70
  review): a role with no effort may run at the CLI default or a repository's `.claude/settings.json` `effortLevel`, so
  `effortRaised` compares an unset effort as `low`: unset to low is not held, unset to medium or higher is. A staffing
  tier floor is compared against `fast` when none was set, so adding a `fast` floor is not held and everyday or above is.
  Verified by unit tests (`roleSpend.test.ts`, `teamFiles/gate.test.ts` "effort set to medium over unset" held) and
  `e2e/cli-tui.mjs` (default to medium asks "Press y to save"); the evolve flow by unit tests
  (`spend.test.ts`, `service.test.ts` "spend raises need the person", `dispatcherEvolve.test.ts` args and scope gate)
  with fake runs and fake completions; no live provider run.
- Hybrid evolve call (2026-11-25, self-healing efficiency step 5; `docs/design/self-healing-efficiency.md`; the "digest"
  here is `synthesizer.ts` `buildDigest`, the text sent to the model, not a `RunDigest`). Facts, each with how it was checked:
  - Cooldown hint: roles in cooldown are listed on one `do not change` line (slugs through `safeLine`, deduplicated, at most
    12, absent when none cool); the digest stays under 2,800 characters and one fence (unit tested, `synthesizer.test.ts`,
    with a fence-breaking, key-bearing slug).
  - Memo: the ledger keeps `hybridMemo { digestHash, outcome, at }` (sha256 hex, `empty` | `refused` | `unusable` | `trimmed`,
    newest only). `empty` = the answer proposed nothing; `unusable` = not parseable JSON; `refused` = the gate refused the
    plan; `trimmed` = every proposed patch was trimmed away (before the memo that first pass applied nothing, so the memo
    hit returns the same empty gated plan, never the deterministic one: the memo may only remove calls, never change which
    plan is applied). A memo older than 14 days (`HYBRID_MEMO_MAX_AGE_MS`, `ratchet.ts`) is ignored and the model is asked
    again (unit tested, `service.test.ts` "hybrid memo"; `synthesizer.test.ts` checks first pass and memo pass give the same
    fingerprint for all four outcomes). A failed or timed-out call stores nothing. An identical digest hash makes no call and returns
    the deterministic plan with a rationale saying so; any change to the digest (runs, team, rejected list, cooldown) calls
    again (unit tested, `synthesizer.test.ts`).
  - `waiting` (recheck fix N2): the model gave a usable plan but `applyCore` refused it for want of a baseline
    (`baselineShortfall`, "waiting for a baseline"). The memo is stored against the same digest hash, with the shortfall
    text in an optional `detail` (waiting only, one line, 300 characters), only when the plan came from the model (strategy
    hybrid) and no other outcome was stored this pass. A pass on the same digest makes no call and `applyCore` returns the
    same refusal text before anything else is decided; the synthesizer returns the `trimmed`-style empty gated plan (never
    the deterministic one, which could apply where the model call did not), so the `plan` field of that refusal is empty
    while the first pass's carried the model's patches (the reason text is the same). A changed digest, or a memo over 14
    days old, calls again and the apply proceeds when the baseline now fills. Not covered: a baseline that fills while the
    digest text stays identical (the baseline searches the newest 50 runs, the digest the newest 10) waits for the 14-day
    limit or the next digest change (unit tested, `service.test.ts` "waiting for a baseline", `synthesizer.test.ts`,
    `ratchet.test.ts` storage).
  - Where written: `applyCore`, so the post-run pass and an explicit apply, under the project's serial chain through
    `writeLedger`. `analyze` reads the memo from its read-only ledger and never writes it (unit tested: analyze leaves no
    memo, a later pass writes one, a later analyze makes no call). Two post-run passes on an unchanged digest make one call
    after an empty or unparseable answer, two after a changed digest, two after a usable answer (unit tested,
    `service.test.ts` "hybrid memo", using team files in 'pending' so nothing changes between passes).
  - Storage: shape-checked on read (64 hex, enum, finite number; bad = dropped), an old ledger without it loads equal to an
    empty one (unit tested, `ratchet.test.ts`).
  - Unchanged: the deterministic strategy and the bench: `npm run bench:heal -- --seed 1` gave an identical `results.json`
    (without `generatedAt`) before and after. It only removes calls; live model answers were not run.
- Detection calibration (2026-11-25, self-healing efficiency step 7, bench "Three changes" item 2; ARCHITECTURE.md "Team
  evolution"; results in `docs/design/org-chart-self-healing-bench.md` "After detection calibration"). Detection only: no
  gate rule, threshold, spend hold or synthesizer patch rule changed. Facts, each with how it was checked:
  - Spawners: a role with `canSpawn` never gets tier_overprovisioned, whatever its work length; it can still be
    under-provisioned (unit tested, `telemetry.test.ts`). Bench: no lead or coordinator tier cut on any seed (was the
    source of the large control's promoted harmful cuts on seed 2).
  - Fast roles: a fast role whose effort is above medium is judged with the same clean-first-pass, short-work rule; the
    synthesizer steps its effort, never its tier; a thin finding's exploration names the effort step (unit tested,
    `telemetry.test.ts`, `synthesizer.test.ts`; bench small:effort-high detected on all three seeds, not detected before).
  - Advisory findings out of the waste score: `ADVISORY_FINDING_KINDS` (skill_crystallization, ceremonial_layer,
    spawner_step_work, unused_role) and any finding carrying an `exploration` stay in `findings` but not in `wasteScore`;
    when more than `MAX_FINDINGS` (12) fire, actionable ones are kept first (unit tested). Consequence: a prompt-bloat or an
    everyday effort finding that only crossed 15 thanks to skill_crystallization no longer makes a plan (bench: small and
    medium prompt-bloat and medium effort-high went from healed to negligible here).
  - spawner_step_work (new kind, advisory): plan steps that ended 'done', had no staffing row bound to them (no
    `StaffingAssignment.stepId`) and whose `owner` names no role of the chart (slug, name or id; '@', case and a trailing
    handle number ignored), in at least 3 of the measured runs. Run digest v4 keeps the owner only as `ownerKey` (a hash)
    and the `unstaffed` flag (unit tested, `runDigest.test.ts`, with an injection-shaped owner). In real runs a step is
    bound only when its `staff.role` matched the spawn, and the run keeps at most `RUN_STAFFING_ASSIGNMENTS_MAX` rows, so
    "unstaffed" can also mean "not recorded": that is why it is advisory (unverified live). Bench: detected on every
    missing-specialty case of all three seeds (missed before, no finding kind).
  - unused_role (new kind, advisory): a non-root role with no agent and no staffing row in a full window of
    `UNUSED_ROLE_RUNS` (10) measured runs (unit tested). Bench: the archivist detected at run 10 on every redundant-role
    case of all three seeds; the healthy controls' final findings hold none (bench report).
  - Both new findings are notes in the plan rationale, never a patch (unit tested), skip the hybrid model call when they are
    the only findings, and their text is built from `safeName` slugs and counts through `safeLine` (unit tested with an
    injection-shaped, key-bearing role slug).
  - Repeated tool sequences (`skills/evaluate.ts`, so also the Skills panel's suggestions, the evolve engine's
    skill_crystallization and the Team review's evidence): a 4-call window counts only with at least 3 distinct tools
    (`SEQUENCE_MIN_DISTINCT`) and no orchestration tool (`ORCHESTRATION_TOOLS`: Agent, Task, TaskOutput, TodoWrite, Skill,
    SendMessage, ListAgents, SubagentHandback, Codex's spawn_report / message_agent / list_team and their legacy names,
    and the harness's set_plan, update_plan, complete_plan, mark_blocked, integrate_worktrees, message_run, list_runs,
    ask_user, todo_list, with or without `mcp__orgai__`). Unit tested (`evaluate.test.ts`); the capabilities, skills and
    store suites passed with no expectation changed; `e2e/skills.mjs` passed but does not exercise sequence findings.
  - Not done: the exploration itself (1 in K steps one tier down with its own first-pass record) exists only as a
    suggestion on the finding; running it needs `runtime/staffing.ts` (a spend file) to pick the cheaper tier for some
    steps and the digest to keep a per-assignment first-pass record. Until then a non-spawner with short, clean work
    (the bench's checker) is still cut on length alone.

- Team evolution trial rule 2 (2026-11-25, self-healing efficiency step 7 / D6, the bench's first change; ARCHITECTURE.md
  "Team evolution", the decision rule in full at `ratchet.ts` "trial rule 2"). Facts, each with how it was checked:
  - Exercised runs only: a run counts toward a trial when a patched role ran in it (digest agent matched by role id, else
    slug) or, in the trial window only, had a staffing assignment or a failed delegation receipt (review fix L1: a failed
    spawn of the patched role is evidence against the change); the root counts in every run (digests keep no root
    agent); a concurrency change counts a run whose OBSERVED peak parallelism (`Shape.maxParallel`) reached the lower of
    the two limits, never the plan's width (review fix L2: model-written plan text decides nothing); a plan with
    neither counts every run. An interrupted trial run always counts and fails the trial. Decided on the first
    `evalWindowRuns` (default 3) exercised runs; after 5 x that trial runs (at most 50) without them it is rolled back as
    inconclusive, never promoted (unit tested, `ratchet.test.ts` "trial rule 2" and "Step 7 review fixes";
    `service.test.ts` "trial rule 2", 15 reviewer-only runs).
  - Comparison: the patched role's own first pass, errors per agent, escalations per assignment and cost per agent; the
    downstream roles' first pass, errors and escalations; today's whole-team `compareMetrics` over the window runs plus
    every error run between the apply and the last window run that did not exercise the change (review fix M1d). From
    that set a run is left out only when provably unrelated (`provablyUnrelated`, review fix M2): it is an error run,
    has at least one erring agent or failed receipt, and every one of them belongs to a role flagged
    tier_underprovisioned that is neither patched, nor below, nor above (the `upstream` chain stored in the scope) a
    patched role; nothing is left out for a change with no role patch or a scope stored without `upstream`. A bad patch
    with identical whole-team figures is rolled back and a good one promoted; a lead cut whose reports start failing is
    rolled back (unit tested).
  - What is guaranteed (reworded after the Reviewer's M1; the old note "every rule only adds a way to roll back" was
    false, because the window and the baseline both changed): every threshold is the old whole-team rule's; rules 1 and
    2 only add ways to roll back; no trial is opened or judged on a baseline under the minimums below; an error run
    inside the trial's span counts unless provably unrelated; a trial opened before rule 2 keeps its stored baseline and
    must also pass the old rule. Not guaranteed: that a new trial is never easier to promote than under the old rule
    (exercised runs only, against the clean exercised baseline, can differ from the first runs after the apply in either
    direction). The remaining case where the new rule can promote and the old one would have rolled back: harm that shows
    only in runs that ended 'done' and did not exercise the patched role (rules 1 and 2 see no patched agent and rule 3
    adds only error runs to the window). A legacy trial judged on the old rule alone still goes through `judgeTrial`, so
    a stored baseline under 3 runs rolls it back as inconclusive (stricter than the old rule). Known limit, not built: a
    ledger holding 200 or more never-expiring rejections freezes evolution (`rejectionsFull`) with no in-app way out;
    follow-up: a forget-rejection command.
  - A rejection a person made (`permanent`) is never cleared: `clearRejected`, run on a promotion, skips every entry with
    `permanent` set even when its fingerprint matches (unit tested).
  - Clean baseline, fixed at apply time in `StoredGeneration.scope`: newest 10 measured runs among the newest 50 in which
    a patched role had an agent (a limit: observed parallelism reached it), without runs inside a rolled-back
    generation's window or error runs of a role flagged tier_underprovisioned (unit tested, `baselineRuns`). Minimums
    (review fix M1a/c, `baselineShortfall`): at least max(`MIN_BASELINE_RUNS` 3, `evalWindowRuns`) runs for every scope,
    skills-only and limit-only plans included, and with a patched non-root role at least
    max(`MIN_BASELINE_ROLE_AGENTS` 3, `evalWindowRuns`) agents of it (root only: of the roles below it). Short of them
    nothing is applied and nothing is rejected: the refusal says "waiting for a baseline" and a later pass tries again
    (unit tested, both suites: one clean baseline run and a skills-only plan on an empty baseline are refused). A
    stored scope under the minimums (written before this fix) is rolled back as inconclusive, never promoted.
  - One role patch per generation and no cut on a role with reports, both gate options the service always sets
    (`one_patch_per_generation`, `cut_on_lead`); direct callers of `validateEvolutionPlan` (the synthesizer, `spend.ts`)
    are unchanged, and the service gates the synthesizer's plan again with them (unit tested; `e2e/cli-org-evolve.mjs`:
    gen_1 is the orchestrator's file-scope block alone, gen_2 the researcher's cut). Why no lead cut: in the bench the
    harmful lead cuts passed windows with no failed step at all; their harm is retries of the reports, which the run
    record does not attribute to the lead (bench rows, seed 2).
  - Rejections: one entry per fingerprint with roles, strikes and a run count; a trial's rejection stops blocking after
    20 runs that used its roles (an agent of them; a failed spawn never ages a rejection), 40 on the second consecutive
    strike, never from the third; a person's rollback never expires; a promotion clears the entry. Counted and stored on
    the apply / post-run path only; analyze counts in memory; history lists blocking ones only (unit tested, both
    suites). Cap (review fix L3, `boundRejections`): above 200 entries expired ones go first, then the oldest that can
    still expire; a pinned entry (one that never expires) is never evicted. With 200 pinned entries a rejection that
    could expire is refused (`addRejected` returns false, the rollback logs a warning) and `apply` refuses every new
    change while the ledger is that full (`rejectionsFull`), so a rolled-back change can never come back unrecorded
    (unit tested).
  - Old ledgers (review fix H1 and M1b). A trial without `scope` keeps the `baselineMetrics` it was opened with and
    nothing derived is stored on it: when a per-role baseline from the runs before its apply meets the minimums it is
    judged under rule 2 on that rebuilt scope (no flagged roles, so no run is left out) and must also pass the old
    whole-team rule (compareMetrics of the stored baseline against the first `evalWindowRuns` runs after the apply);
    otherwise it is judged on the old whole-team rule alone; an unreadable plan is closed as inconclusive (unit tested,
    both suites). A rejection written before the expiry fields (no `strikes`, `seen` or `countedUntil`) is pinned
    (never expires) unless it is provably a trial settlement's: reason starting `trial regressed: ` (the only reason
    `settleTrial` wrote from 2026-11-11 to 2026-11-25, checked with `git log -p` on `service.ts`), a `generationId`
    whose generation is still in the ledger, rolled back, with `trialMetrics` and an `outcomeReason` starting with the
    same text; such a trial rollback names no role, counts every measured run and expires after 20. Any expiry field
    present but malformed, or a `permanent` other than absent / false, pins the entry. Residual case: a person who
    rolled back a PROMOTED generation and typed a reason starting `trial regressed: ` themselves reads as a trial
    rollback (unit tested: a person's old rollback never expires over 500 runs; a proven trial rollback expires at 20;
    an unproven one and malformed ones never expire).
  - Bench (`npm run bench:heal`, seeds 1 to 3, before and after in `docs/design/org-chart-self-healing-bench.md` "After
    the trial rework"): no harmful cut promoted, made worse 2 / 13 / 0 to 0 / 0 / 0, blind trials 0, median runs per
    decision 3 to 4. Not verified: live runs; whether the real runtime's runs give the per-role signals the simulator does.
- Run digests (2026-11-25, self-healing efficiency step 1, first half; `docs/design/self-healing-efficiency.md`, ARCHITECTURE.md
  "Team evolution"): `src/main/store/runDigest.ts` `digestRun(record)` is the one place a finished run is reduced for the
  self-healing loops; `RunStore.getDigest(runId)` caches its body beside the record (`runs/<runId>/digest.json`) and the
  evolve engine reads digests through the host ports `listRunDigests` / `getRunDigest` (`host/bootstrap.ts`, next to
  `listRunRecords`, which stays for the bench). Facts, each with how it was checked:
  - Same results: `diagnose` over records, over digests and over digests read back from a sidecar give equal diagnoses
    and metrics (unit tested, `runDigest.test.ts`); the existing evolve suites pass with unchanged expected values (unit
    tested); `npm run bench:heal -- --seed 1` gives the same `results.json` as before the change apart from `generatedAt`
    (run before and after, compared with the field removed).
  - Fewer parses: with the host's ports a second analysis calls `getRecord` for no run, and after a new run only for that
    run; settling a trial parses only a window run that was never digested (unit tested, `evolve/digestSource.test.ts`,
    a real RunStore on a temp folder). A run first digested by its trial settlement is parsed once. The Team review's
    evidence reads digests too (2026-11-25, second half: `getDigest` dep, `capabilities/evidence.ts`; a pass after one new
    run calls `getRecord` for that run only, unit tested in `capabilities/service.test.ts`), and `skills/evaluate.ts`
    `gapFindings` is the one implementation of repeated sequences and corrections for both (see
    `docs/agent-notes/assistants-skills.md` "Evidence from digests"). The skill evaluation reads digests as well
    (`SkillEvaluationDeps.getDigest`; over 20 already-digested runs it parses no record, unit tested in
    `skills/evaluation.test.ts`; findings from digests equal findings from records, `evaluate.test.ts`). A run still in
    progress is digested from `getRun` (the in-memory record, never cached), not `getDigest`, whose stored record may lag
    or not exist (unit tested); the Team review lists only runs with an `endedAt`, so it has no such gap. A tool name that
    is not a plain identifier (key `#<hash>`) is shown to the person as "an unnamed tool" / "a tool"; keys and evidence
    ids are unchanged (unit tested). `hideHome` also matches `\users\x` in any letter case.
- Evolution and skills (2026-11-25, self-healing efficiency step 7, D7 and D8; facts and checks in
  `docs/agent-notes/assistants-skills.md` "Fresh findings for evolution" and "Skills drafted by evolution"): the host's
  evolve wiring reads `skillEvaluation.fresh(projectId)` (deterministic findings from the cached digests, no model, the
  stored evaluation untouched) and falls back to the stored report only when that is null; `skills` is
  `evolveSkillsPort(skills)`, which creates every evolution skill disabled, refuses any enable request and refuses to
  delete a skill a person switched on. Because `setEnabled` now exists, `planFor` no longer drops new skills: a hybrid
  plan's skills (at most 3, gate-checked) are applied disabled, and a rollback removes them. Spend: nothing new is
  enabled, so no prompt grows until a person turns a skill on; no model call, tier, budget or default changed.
  `bench:heal -- --seed 1` gave an identical `results.json` apart from `sha` and `generatedAt` before and after: the
  bench builds its own ports (no `skills` port at all, so it still cannot exercise a drafted skill; a follow-up for the
  bench owner). Evolution still reads digests for runs and the fresh findings still raise `skill_crystallization`;
  moving advisory findings out of the waste score is another change and is not relied on here. Only a plan from the hybrid strategy (which the caller asks for; unchanged) carries new skills,
  and the unattended post-run pass applies them the same way (disabled) and never enables one.
  - Cache key: `DIGEST_VERSION`, the record file's size, mtime in ns and inode, and the run's `endedAt` in the index, so a
    continued run (its record rewritten) is digested again; the transcript length the handoff suggested is capped at
    5,000 entries and could not tell a continued run at the cap (unit tested: continued run, open run not cached).
  - Not trusted as found: a sidecar that is not JSON, foreign, of another version or run, or whose body fails
    `parseDigestBody` (types, bounds, key and hash patterns, no control characters or angle brackets in excerpts) is
    recomputed and rewritten (unit tested with five corrupt shapes). Written with a unique temp name and an atomic rename,
    best effort; it is a derived cache, so it is not under the data folder's write lock (several `orgai` sessions write the
    same content; a record rewritten while it was read is not cached: the key is taken again before writing). The
    two-session race itself is not tested.
  - Short redacted run text, nothing else (version 2, Reviewer Lows): slugs, role ids, tool names and skill ids are
    `digestKey` (plain identifiers kept, anything else `#` + 16 hex of sha256); plan step ids are opaque and staff roles
    hashed; error repeat keys are hashed; changed-file prefixes and unavailable tool names go through telemetry's
    existing sanitizers (`dirPrefix`, which now hides home folders first, `safeName`). Run text IS kept in two places,
    redacted: evidence text (permission rules asked for, connection searches: `redactRunText` = `redactCredentialWords`
    (URL userinfo, the value after `--password` / `--token` / `-u` / `-H` / `--header` / `--auth` / `--bearer`, `KEY=value`
    with a secret name, Authorization headers) then `redactEvidence`; home folders to `~` (`hideHome`: drive, UNC with
    either slash, `/Users`, `/home`; a folder name of up to three words is taken whole when a separator follows it, a
    spaced name at the very end of a text keeps its later words), hidden characters removed, 200 chars) and correction
    excerpts (`safeLine` with home folders hidden, 160 chars, angle brackets removed). Correction words are hashed from
    that same redacted text (before, from the raw text: a secret or PIN would have become a hash someone could test
    guesses against). Hidden characters are the set in `capabilities/sanitize.ts` (`HIDDEN_RUN` / `HIDDEN_CHARS`:
    controls, soft hyphen, Arabic letter mark, Mongolian vowel separator, Hangul fillers, bidi, zero-width, tag
    characters, line separators), used for writing and for the shape check on read (`runDigest.ts` already imported
    `sanitize.ts` for `clampText`, so no new dependency). `DIGEST_VERSION` is 3 (credential words and spaced home folders): sidecars of version 1 and 2 are recomputed on
    first use. A secret `redactRunText` does not recognise stays in an excerpt (not caught: a password after a flag the
    list does not know, `user:pass@host` without a scheme, `-p`). Unit tested with an injection-shaped
    fixture, a secrets / home-folder fixture, hidden characters in a rule, a search and a correction (written and
    refused on read), a UNC and a `/home/alice` changed path, and `<` in a rule (kept as text, sidecar still valid).
    Hashes of short names (a role called "builder") can be guessed by trying names; they are equality keys, not secrets.
  - Two store races (Reviewer Lows): a sidecar write checks that the run is still in the index and its record file still
    exists before it creates the run's folder, and after the write takes back its own file (and the folder only if empty)
    when the run vanished in between, so a write racing `removeRecord` / `removeProject` leaves no orphan folder (unit
    tested with the guards off to see the test fail; the true two-thread race is not tested). A record rewritten with the
    same `endedAt` is digested again because the key holds the file's size, mtime and inode (unit tested with a same-size
    rewrite and set file times).
  - The summary part (status, project, timings, cost, skills loaded) is never cached: it is read from the run index on
    every call, so `moveToProject` and legacy usage normalization show at once (unit tested for a move).
  - The digest code is handed to RunStore as `runStore.digester` (`runDigester`), so `cli/client/readOnlyStore.ts`, which
    imports `store/runs.ts`, does not pull in the redaction helpers (and through them `runtime/codexAppServer.ts`);
    checked by walking the static import graph of `readOnlyStore.ts` before and after, not by a test.

- read_document (2026-11-18; ARCHITECTURE.md "Run outputs"): a harness tool for files the provider's own Read refuses ("cannot read binary files" on xlsx, docx, pptx). Contract: `read_document { path, sheet?, startRow?, rows?, startColumn?, columns?, part? }`, audience 'all' (listed for every role on work, single and Chat runs; a role without Read is refused at call time; never listed on setup-like or build sessions); results are fenced data like read_output (a notes block, then the text block), at most 96 KB (`READ_DOCUMENT_MAX_BYTES`) and marked truncated. Sheets: rows default 200, max 1,000, columns max 128, the sheet list with row and column counts, notes naming the next `startRow` / `startColumn`; docx and pptx in 96 KB `part`s; text up to 96 KB. Refused with a named type and a next step: PDF (no text library; see open items), images, archives, executables, media, SQLite, OpenDocument, legacy .xls / .doc / .ppt / .msg, password-protected Office files, damaged packages, unknown binaries. Path safety: `runtime/documentAccess.ts` header (role with Read, path form, caller cwd, Claude Read deny / ask rules, then `contextPack.ts` `openGuardedFile`). Mock: `[mock:read <path>]` makes the root call it and say the result. How it was checked: unit tests only, on Windows 11: real temp folders, a real directory junction escape, xlsx / xlsm / docx / pptx fixtures built with OrgAI's writers and jszip, synthetic CFB and binary buffers, Read rules files, a role without Read, fencing of `>>>` and the user marker; the file-symlink cases (a link out of the project, a link to a control file, a link to a denied file) skip on this machine (EPERM without the symlink privilege) and run on CI's macOS. Read rules are matched against the target as written and its real path, each anchored at the project, home and settings folder as written and at their canonical spelling (`canonicalPath`, memoised per call; fixes CI's red "link to a denied file" test on macOS `/var` and Windows 8.3 paths), covered here by directory-junction regressions (project, home, in-project link, absolute rule through a link) that fail without it and by an injected-canon unit test; the file-symlink CI test itself still only runs on CI. Adapter caller identity and the Claude PreToolUse gate are checked with a fake SDK and a fake Codex app-server. e2e: outputs (one renderer focus check failed once and passed on the rerun), outputs-versions, outputs-notes, outputs-slides, self-help and runs pass after the preview refactor; no e2e drives `[mock:read]` yet. Unverified: any live Claude or Codex call (including whether Claude's `_meta.toolUseId` reaches the in-process server; without it a report's call while other reports run is attributed to nobody, gets the root's role check after the hook gate and resolves relative paths from the project folder), real Office files from Excel / Word / PowerPoint, legacy files over 1 MB whose stream names sit past the first 1 MB (they get the generic compound-file sentence), Claude Code's exact Read pattern semantics (`readRuleCovers` tries each documented form several ways, so it can refuse more than Claude Code would, and it returns "cannot check" for a body it does not fully understand, which refuses everything in the project: `[ ] { } !` in the rule, a `..` segment, a backslash off Windows, a drive-relative `C:x` on Windows; on Windows a backslash is a separator and `C:/x`, `/C:/x`, `//C:/x`, `.` and `./` are understood; whether it can ever refuse less than Claude Code is not verified; glob syntax applies only to the rule's own text, so a project path holding `[` or `{` is fine) and drop-in managed settings (`managed-settings.d`, not read). Settings files, including the managed policy file (`C:\Program Files\ClaudeCode\managed-settings.json`, `/Library/Application Support/ClaudeCode/managed-settings.json`, `/etc/claude-code/managed-settings.json`; missing = no rules), are opened once without blocking or following a final link and read from the handle only when a regular file of at most 1 MB; a link (so a symlinked `~/.claude/settings.json` disables the tool), FIFO, device, folder or larger file fails closed. Refusals are OrgAI-authored sentences; sheet names and reader error messages from the file follow in a fenced data block (`refusalText`). Open items: PDF text (recommendation: `pdfjs-dist` legacy build, Apache-2.0, size and current version to be checked before adding it (not looked up in this change), run with no worker network access and a page / byte budget, behind the same queue; the Reviewer must pass it), legacy binary Office formats (no safe pure-JS reader in the tree; keep refusing), workbooks past the 8 MB XML preview cap (refused; a streaming reader was dropped for security, Reviewer H1).

- edit_document and ink notes (2026-12-03; ARCHITECTURE.md "Run outputs", last two bullets). Agents read Office files with read_document, create them with produce_output and change existing .xlsx / .docx / .pptx with `edit_document { path, operations }` (no skill needed; `prompts.ts` `officeToolsText`). Contract and access rules: types.ts `EDIT_DOCUMENT_*`, `runtime/documentEdit.ts` header. Facts and how each was checked:
  - Access: role without Edit / Write, unresolved report, setup-like / build / unbound runs, plan mode, outside the write roots, a reference folder, `.git`, a control file, a missing file, a directory junction leaving the project (real junction on Windows 11), Edit / Write / MultiEdit deny and ask rules, an unreadable settings file and an uncheckable pattern all refuse: `documentEdit.test.ts` with a real outputs service in temp folders. The permission card in default mode, deny writing nothing, acceptEdits / bypassPermissions / whole-tool allow rules writing without a card, dontAsk refusing and a session grant covering later calls: same file, with a fake `requestPermission`. The request carries no suggestions, so the desktop card and the TUI offer Allow once and Deny only (read in `permissionCopy.ts` by the Reviewer, not run); a 'session' / 'project' answer can only come from a socket client, and RunManager then still broadcasts `savedToProject: true` for a 'project' answer although nothing is saved (Reviewer L-b, open). Path-scoped allow rules such as `Edit(docs/**)` are not matched by OrgAI, so they still get the card (unverified against Claude Code's own matching; deliberate, it can only ask more).
  - Writes: an indexed output gets version n (source 'agent') and `output.versioned`; a plain file is written atomically with a copy of its old bytes in `<data>/projects/<id>/edit-backups/` (20 newest kept); a refused op leaves the file byte-identical; the RunManager binding (scope, source from the agent record, event, row, push, the run cap) is checked on fake services in `runManagerOutputs.test.ts`. No UI restores an edit backup yet (open item).
  - Formats: macro-enabled and legacy names, OLE bytes, non-zip bytes, a workbook renamed .docx, VBA parts, macro-enabled content types, a zip bomb (40 MB of zeros in a docx) are refused before parsing (`documentEdit.test.ts`, `editDocument.test.ts`). Each editor's round trips read back through the previews and `readDocument.ts`, untouched entries are byte-identical (docx / pptx; the xlsx is rewritten by exceljs), every blocker and every refusal sentence has a test (`editXlsx.test.ts`, `editFormula.test.ts`, `editDocx.test.ts`, `editPptx.test.ts`). The xlsx part allowlist and blockers were found by building fixtures, loading and writing them with exceljs 4.4.0 and diffing; real Excel workbooks were not available, so false refusals on real files are likely (tables, defined names and notes on empty cells refuse on purpose).
  - Formulas: an allowlist of about 600 built-in function names compiled from memory of Excel's catalogue (not checked against a vendor list); a missing legitimate function refuses visibly. IMPORTTEXT / IMPORTCSV / INDIRECT / CELL("filename") through a cell reference are refused (Reviewer H2 regressions), and so are functions passed by name (`MAP(A1,WEBSERVICE)`, `_xleta.` names off the list) and non-standard spaces or fullwidth parentheses (recheck regressions in `editFormula.test.ts`); whether Excel really calls WEBSERVICE or IMPORTTEXT passed by name is unverified. Excel's behaviour on opening a file with these formulas, and whether new functions need the `_xlfn.` prefix to avoid `#NAME?`, are unverified.
  - Ink: clamped and rounded coordinates, caps refused before walking, sparse arrays refused, labels fenced, ink refused on non-drawing kinds (`notes.test.ts`, `revise.test.ts`, `outputsHandlers.test.ts`). Comment-less marks are said in OrgAI's voice (`revise.test.ts`, `harnessTools.outputs.test.ts`).
  - Spend: the tool definition adds 885 characters (Codex) per request on the root and the single assistant (`toolDefinitionSize.test.ts` bounds raised, reasoning there); code-project reports do not get it. Engagement reports also carry it and have no budget case yet.
  - Unverified: any live Claude or Codex call, Excel / Word / PowerPoint / LibreOffice opening an edited file, real signed or tracked documents, macOS and Linux, the renderer's ink drawing and side viewer, the `[mock:edit]` marker in an e2e script (none yet). Open: per-report plan modes (a report started in plan mode under a non-plan root) are judged by the run's mode in force only (Reviewer L9); docProps/app.xml slide counts are not updated after pptx append or delete; set_notes drops rich formatting of old notes.

- UI overhaul additions (`docs/design/ui-overhaul/impl-runtime.md`; unit-tested, desktop only, live use unverified):
  - Agent import takes a folder the user picks (`importSources.pickAgentFolder` -> `AgentImportInput.sourcePath`, remembered
    per window in `agentFolderPicks.ts`) or another stored project (`fromProjectId`); both still go through the same scan,
    digest and Undo. Imported names, descriptions, prompts and tools are untrusted: the dialog shows hidden characters.
  - Built-in templates `builtin:code` and `builtin:engagement` (`setup/builtinTemplates.ts`): read only, never stored, listed
    first, applied counts kept in the index (`builtInApplied`); `templatesExtra.duplicate` saves a copy named "<name> copy".
    Tests: `templatesBuiltIn.test.ts`, `templates.test.ts`.
  - Skills: `skillsExtra.duplicate` names the copy `<name>-copy` (skill names allow only lowercase letters, digits and
    hyphens) and copies no grants; `skillsExtra.export` writes a new folder under the picked folder, never overwrites,
    refuses symlinks and never takes a Windows device name (`con`, `nul`, `com1`...).
  - Branches and copies: `maintenanceExtra.finishedCopiesSize` (a bounded lstat walk) and `deleteBranch` (see
    core-runtime.md "UI overhaul runtime"); `mainBranch`, `requireTestsPass` / `testCommand` and `keepFailedBranchesDays`
    are project settings only the desktop window can widen.
  - `Role.knowledgeWrite: false` makes an engagement role read-only on the knowledge graph (call-time refusal; the tool stays
    listed).

## Renderer

- Agent import (renderer): the New project form shows `foundLine` ("Found 2 Claude Code agents and AGENTS.md.") and an "already a project" line from `checkPath` (debounced 300 ms), and with agents present swaps the Architect checkbox for a radio group (`[data-testid=setup-choice]`: import / architect / default; submit "Create project and review import", or "Open <name>" when the folder is already a project, with a secondary "... anyway"). Import creates the project with the default chart and sets `importRequest` in the store; `views/OrgChartView.tsx` then opens `components/import/ImportAgentsDialog.tsx` (mount-only-while-open, re-previews on every choice, always sends the preview digest, ConfirmDialog whenever replacedRoleIds is non-empty on a non-fresh chart; the apply error shows in the footer with Refresh preview and takes focus; `lib/ipcError.ts` strips the IPC wrapper). The Org chart tab has Import agents and Export to repo buttons and, in the `.frame-top` region above the canvas, a "not imported" Banner (remembered in localStorage per project, `lib/agentImport.ts`), the apply notice with Undo (`importNotices` in the store: undo saves `previousRoles` and expires on the first chart edit, comparing against `importedRoles`; the chart is fitted after an import and an Undo) and the export path notice. Project settings > General > Connection has a read-only "Role models" disclosure. Pure logic and tests are in `lib/agentImport.ts`; e2e is `e2e/import.mjs` (in e2e:free). Not built: a file/folder chooser in the dialog (the contract scans the project folder only), the Architect-setup "sees the agents" note, and a link to Connection settings from the dialog.
- Run outputs (renderer; spec `docs/design/outputs.md`, landed details in its section 12): deliverables are shown inside
  the window. Surfaces: run side tab `side-tab-outputs` (`run-outputs[data-mode=list|detail|split]`, `run-output-row`,
  `run-output-show`, `run-output-back`), project tab `tab-outputs` between History and Knowledge on every stored project,
  never the assistants (`views/OutputsView.tsx`: `outputs-filters`, `outputs-search`, `outputs-kind[data-kind]`,
  `outputs-kind-all`, `outputs-run-filter`, `outputs-count`, `outputs-status`, listbox `outputs-list` of
  `output-row[data-id][data-kind][data-missing]` grouped by day, `outputs-more` past 300, SidePanel `outputs-detail`,
  `outputs-empty`, `outputs-clear-filters`), RunMeta chip `run-meta-outputs`, transcript rows
  `output-write-row[data-state=produced|registered|refused]` with `output-write-show`. Detail `output-detail` (heading
  `#output-detail-heading` takes focus, `output-run-link`, `output-missing`, `output-detail-open`) and the `output-more`
  popover `output-actions` (Open only for kinds main opens, `canOpenOutput`; Delete only for produced files,
  `output-delete-confirm`). Previews (`OutputPreview.tsx`, `output-preview[data-state][data-kind]`) are React elements
  built from main's `OutputPreview`, never HTML: `output-doc` (headings shifted to h4..h6, links only http(s) / mailto,
  images only safe data URLs), `output-sheets` (`output-sheet-tab`, `output-sheet-table`, letters and row numbers
  sticky, formula in the title, "More rows not shown." never a count), `output-md-view` Rendered | Source,
  `output-csv-table`, `output-text`, `output-svg-img` (SVG only as an img data URL), `output-image` with
  `output-image-size`, and `output-mermaid` (lazy mermaid 12.3.0, strict, `htmlLabels: false`, renders queued; the SVG
  is drawn only after `lib/outputSvg.ts` `safeMermaidSvg` refused scripts, foreignObject, animation elements, `on*`,
  external hrefs, resource attributes, comments, processing instructions, non-SVG elements, script / html data addresses
  and non-fragment `url(`; the checked root is imported with `document.importNode` into a shadow root, never re-parsed
  from text, so there is no `dangerouslySetInnerHTML` in the renderer). Pure helpers: `lib/outputs.ts`,
  `lib/outputsRun.ts`, `lib/outputPreview.ts`, `lib/outputSvg.ts`, `lib/outputsList.ts`; atlas `run-outputs` /
  `project-outputs`. Checked by unit tests and `e2e/outputs.mjs` (mock `[mock:outputs]`, Windows, 1024x640 and
  1600x1000, both themes). Unverified: native Open / Show in folder / Save as, Copy SVG's clipboard, real Word / Excel
  files, screen readers, macOS, Linux. Open: no View > Outputs menu item, no Dashboard line, rows past 300 not driven,
  no UX walk of the built feature.
  - Post-walk fixes M1-M5 (`ux-review-outputs.md`): `output-detail-expand` "Larger view" (Maximize2) in the detail head opens
    `output-dialog` (a `Dialog`, near full window, same `OutputPreview` and actions, `output-dialog-meta`,
    `output-dialog-open`, `output-dialog-notice`; Esc and Close return focus to the button). Diagram and SVG previews
    zoom: `output-mermaid-zoom[data-value=fit|<scale>]` (both kinds) with `output-zoom-out`, `-fit`, `-actual`, `-in`,
    `output-zoom-readout` (a status), keys `+` `-` `0` (0 = 100%) while the drawing region has focus, 25% to 400%, Fit
    never above 200% (`lib/outputZoom.ts`; the size is set in px with `!important` inside the shadow root because
    Mermaid writes an inline max-width; `components/outputs/ZoomControl.tsx`, `SvgPreview.tsx`). In the run side tab under
    480 px the first detail says `output-wide-hint` "Drag the panel edge or use Larger view" once ever
    (localStorage `orgai.outputsWideHint`). Remove from list asks first (`output-forget-confirm`, "The file stays at
    <relPath>. It leaves OrgAI's list and cannot be added back from here."); there is no undo and none is possible
    without a contract change (OPEN: a restore channel). The announcement counts the chain's outputs when it is
    spoken (`unannouncedTitles`) and `joinAnnouncement` puts a full stop between joined lines. One vocabulary:
    `lib/outputs.ts` `kindLabel` (Word document, Excel workbook, Diagram, Markdown, Text, CSV, JSON, SVG, Image, PDF,
    File) in rows ("Produced Word document Project plan", `producedSentence`), meta, detail and chips (`kindChipLabel`:
    Word, Excel, full label as title); `output-ext` badge (".docx") beside titles; search also matches the kind name,
    "word", "excel" and the extension. History rows show `history-outputs` "N outputs", which opens the run on its
    Outputs tab. Driven by `e2e/outputs.mjs`; not seen: a real SVG output, the hint in a run window.
  - Outputs 2 Phase C (2026-11-07; spec `docs/design/outputs-2.md` "Phase C implementation notes", which lists the testids
    and deviations): one seam, `components/outputs/outputDetailContext.ts` (`OutputDetailValue`: viewed version, versions,
    notes, tab, mode preview | edit | compare, dirty / registerSave / guard, selection, region tool, shown note, `announce`
    into the surface's one `output-live`, `openRevise`), provided by `OutputDetail` (S3) and `OutputViewer` (S4, the Larger
    view with the notes drawer); reads through `useOutputData.ts` (versions, notes, revisions), refetched on the store's
    `outputTick[id]` (every outputs:changed naming the output, output.created, output.versioned). Store slice:
    `outputTick`, `outputChange`, `outputSeenVersion` / `markOutputSeen` ("New" badge; marked only while the detail is on
    screen), `outputDrafts` (session editor drafts), `pendingRevisionsByRun` (RunMeta `run-meta-revision`; dropped on
    output.versioned for that output or when the run finishes). Features: version select, Versions tab, old-version banner,
    Restore (no confirm), Rename, Delete for every output (`DeleteOutputs.tsx` `useDeleteOutputs`, single and bulk, through
    deletePreview and `expectedVersionCount`), Compare (`ComparePanel` + `CompareText` / `CompareBlocks` / `CompareCells` /
    `CompareTwoUp` / `CompareSlides`, `lib/outputDiff.ts` with the docx blockText twin), editors (`OutputEditor`,
    `EditorBar`, markdown / text / json / svg source / mermaid split / CSV cell grid `lib/csvGrid.ts`; Save through
    outputs:saveEdit with the stale path, the leave guard `confirmLeaveOutput()` on every selection change in OutputsView and
    RunOutputs), slide viewer (`SlideViewer` / `SlideStrip` / `SlideStage`, React elements only, `lib/slideStage.ts`), notes
    (`NotesPanel`, `NoteTools`, `NoteComposer`, `NoteMarks`, `RegionLayer` + `useRegionKeys` in PanZoomSurface and the slide
    stage, `lib/outputNotes.ts`), revise (`ReviseDialog`, `RevisionStatus`, diagram "Ask the team to fix it", transcript
    Revise link, `lib/outputRevise.ts`), project tab List | Grid, thumbnails (`OutputThumb`, `useOutputThumb`, at most 3
    in flight, `lib/outputThumbs.ts`), select mode and bulk delete, external edit status (`ExternalEditStatus`, outputs:watch).
    Checked by unit tests and e2e `outputs.mjs`, `outputs-versions.mjs` (+ `outputs-compare.part.mjs`,
    `outputs-edit.part.mjs` on a second project), `outputs-notes.mjs` (+ `outputs-revise.part.mjs`; the mock's default
    script answers the revise request), `outputs-slides.mjs`, all at 1024x640 and 1600x1000 in both themes; the e2e
    scripts make their data with ORGAI_MOCK_SCRIPT (not the `[mock:outputs-all]` / `-v2` markers) and wait for finite
    animations (`lib.mjs` `settleMotion`) before layout checks. Not in the shared tables yet (src/shared, not renderer):
    SHORTCUTS entries for Ctrl/Cmd+Shift+M, Alt+Left / Right, F3, Ctrl/Cmd+S and the atlas testIds. Unverified: a real
    Word / Excel / PowerPoint round trip (outputs:watch only through main's tests), saveImage's native dialog, screen
    readers, macOS, Linux; no UX walk yet (`ux-review-outputs-3.md` is the next step).
  - Usability pass (2026-11-17; walk and re-walk `docs/design/ux-review-outputs-usability.md`, as-built in `outputs-2.md`
    "Usability pass"): the detail toolbar is at most four controls, picked by `lib/outputToolbar.ts` `primaryAction` (edit /
    edit-external / open / revise; unit-tested) plus Add note, Larger view (icon-only in the panel, absent for pdf and
    other: `hasPreviewKind`) and More; non-primary actions live only in More with their old testids (`output-revise-item`
    is gone, it is `output-revise`); every More item focuses `output-more` before acting. Region kinds reach Off / Box /
    Circle (`output-note-region-*`, menuitemradio, aria-checked) from the Add note menu (`output-note-selection`). The panel
    head shows `output-version-solo` "v2 of 2"; `output-version-select` is only in the Larger view. Diagram panel toolbar:
    mode, compact zoom (no `output-zoom-actual`), `diagram-more`; `output-open-large` removed. Previews open contained
    (`lib/outputZoom.ts` `initialView`, 0.6 legibility floor; unit-tested); `isLargeDiagram` needs 40+ shapes. Project tab:
    pane 3fr / list 2fr, filters stack over the list below 1280 px, pane folds only under 640 px of tab. Run side tab rows
    are one `run-output-show` button plus More. `lib/outputs.ts` `outputsOfRuns` also matches `current.runId`, so a run that
    only added versions lists them (unit test; seen on an ended mock run by the re-walk; a live run not driven). A version a
    run wrote that a later run superseded still does not list (the index keeps only the current version's run). Checked by
    `e2e/outputs.mjs`, `outputs-versions.mjs`, `outputs-notes.mjs`, `outputs-slides.mjs` (both sizes, both themes), the
    Reviewer (no Critical / High) and the UX re-walk's measurements; screen readers and macOS not checked.
  - Output pane beside the chat (2026-12-04; spec and "Implementation notes" `docs/design/outputs-viewer.md`): a run's
    output opens in `components/outputs/pane/OutputPane.tsx`, an overlay in `FrameStage`'s `overlay` slot
    (`.frame-stage-overlay`) over the right of the stage, never covering the toolbar, tray, dock or composer. Width
    (`lib/outputPane.ts`): under 560 px of stage it takes the whole stage (`data-mode=takeover`, the stage's other
    children get `inert` + `aria-hidden` + `data-output-pane-covered`), else `clamp(380, 45% S, 680)` and at most S-200
    (`beside`), a dragged width (`output-pane-resize`, `orgai.outputPane.width`) within [320, S-120] (2026-12-10; was
    S-200 with the handle only from 900 px of run body), handle with a visible grip in every beside mode, none in
    takeover. Per-kind looks (2026-12-10, `.output-preview[data-look]`, `lib/previewLook.ts`): see `docs/design/outputs-viewer.md`
    "Implementation notes (2026-12-10)". Opening: `useOutputPaneAutoOpen` snapshots the chain's first loaded list; later new
    outputs and agent versions (updatedAt within 60 s) go through the pure `decideAutoOpen` (setting
    `AppearanceSettings.openOutputsBesideChat`, row `setting-open-outputs-beside-chat`; closed by the user until an
    explicit open; previewable kinds only; bursts of 4 s quiet / 20 s cap keep the first and fill the strip
    `output-pane-new`). State per chain in the store's `outputPaneByChain` (memory only). An automatic open never moves
    focus; an explicit keyboard open focuses `output-pane-title`; close returns focus to the opener, else the toggle
    `output-pane-toggle`. Motion: transform and opacity only, end states under reduced motion. The Files side tab is list
    only now (`run-outputs[data-mode=list]`; `run-output-back` and the detail / split modes are gone); its Show,
    `output-write-show` and the RunMeta chips open the pane through `openOutputInPane`. Mark-up: `mark-tools` (Select,
    Highlight, Draw, Erase, Box, Circle by kind, `lib/outputMarks.ts toolsFor`), ink (`InkLayer`, `lib/outputInk.ts`,
    anchor 'ink' within the contract caps, drawn only from clamped numbers), the draft card `mark-draft` (Keep mark =
    `noteAdd` with the comment, possibly empty), the Marks list `marks-tray` / `mark-row`, Ask the team `ask-team`
    (`outputs:revise` scope notes to the run in view, else `ReviseDialog`; key-repeat and double-activation guard;
    refusals keep the marks), "Keep this mark?" `mark-keep-dialog` on close / step with a draft, and auto-keep on leaving
    the conversation. A new agent version while the user works in the pane holds the viewed version in the same render
    (`OutputDetail` `holdOnUpdate`) and shows `output-pane-stale`. Checked by `lib/outputPane.test.ts`,
    `outputInk.test.ts`, `outputMarks.test.ts`, `tokens.test.ts`, the e2e scripts `outputs-pane.mjs` (new),
    `outputs.mjs`, `outputs-notes.mjs`, `outputs-slides.mjs`, `outputs-versions.mjs` on Windows at 1024x640 and
    1600x1000 in both themes, and the Reviewer (one High and four Mediums fixed; open Lows in the spec's notes).
    Unverified: ink contrast on real drawings, screen readers, a real pen or touch, macOS and Linux.
- Team files (renderer; spec `docs/design/team-files.md`, walk `ux-review-team-files-pre.md`): store `teamFilesByProject` (seeded by `listAttention` at boot, `refreshTeamFiles(id)` on Team tab open, kept fresh by `onTeamFilesChanged`), `teamFilesFocus` / `requestTeamFilesFocus` (Needs-you rows land focus on the card). `lib/teamFiles.ts` holds the pure wording (`teamFilesLine`, `approveBlockedReason`, `teamAttentionItems`; repo text goes through `showHidden`). Team tab: a quiet polite line `team-files-line` in the toolbar's second row (not a Banner) with Commit (`team-files-commit`), Review changes, Turn on (`team-files-enable`) and off/shared-folder/problem/rejected wording; the approval card `team-files-card` (DecisionCard classes in the FrameTray, `team-files-change[data-kind][data-action]`, ClampText before/after, full MCP target, stored sign-in, reach, `team-files-approve` / `-reject` digest-bound, stale digest re-fetches, `omittedChanges` or a problem makes Approve inert with the reason); applied-at-once notice `team-files-applied` with `team-files-undo` naming the files Undo rewrites (inline in the status line since the post-landing fix-up, not a Banner). "Export to repo" is gone; "Import agents" reads "Import from other tools" and ignores source 'orgai' while team files are on. New project: `components/dashboard/TeamFoundPanel.tsx` (`team-found*`), primary "Create project" sends `teamFiles: { digest }`, never the default chart, Replace or import path; Architect is the checkbox `team-architect`; refused with problems, omittedChanges or no digest; an existing project on the folder makes "Open <name>" primary with no "anyway". Needs-you: a pending or problem status is one decision (`needs-item[data-kind=team]`, `dash-needs-row[data-kind=team]`, bell, badges, hero, `hasDecision`, Go to decision). e2e `e2e/team-files.mjs` (in e2e:free, temp git repo; 1024x640 and 1600x1000, both themes). Reviewer: no Critical or High, mediums fixed. Open: the `DecisionCard` shell needs a run so the card reuses its classes; bell popover team item and omitted/problem cards, `team-found-blocker` / `-existing` not driven by e2e; the new-project panel was not seen by eye or walked; no UX re-walk yet; an outside `git commit` shows in the line only after main's cache (up to 60 s).
  - Post-landing fix-up (UX walk `ux-review-team-files.md`; spec section Surfaces): Approve is inert until the card's change list (`team-files-body`) was scrolled to its end or fits (a compact frame's hidden body counts as unread); in a frame under 720 px (`@container frame`) the stage keeps 30cqh, the card fills the tray, only the body scrolls, the footer hint is hidden; the Team assistant link sits in the card head. Notice and status line share one row (`TeamFilesLine` children, `TeamFilesAppliedNotice` renders `team-files-applied` / `-undone` spans). `useTeamFilesActions` keys `message` and `error` to `statusKey(status)` (no `clearMessage`; a rejection and an Undo add no message). `undoNoticeLead` follows `undo.label`: main replaces `undo` on Approve but keeps `applied`, so the old applied summaries no longer pair with the new file list (M6; main's inconsistency, see report to main). `TeamFilesPointer` (`team-files-pointer`, "Open in Team") in RunMeta and NewRunPage while changes wait. Found panel: `foundSummary`, `repeatedReasons`, `setSettings` in `lib/teamFound.ts`. `PROBLEM_NEXT` names the next step for a file problem. e2e/team-files.mjs measures stage height, scroll-to-end before Approve, stale messages and the pointer at both sizes. Reviewer Lows fixed: the hidden-characters chip title is `HIDDEN_SHOWN_TITLE` (one backslash-u), `changeHasHidden` covers `toolsBefore` / `toolsAfter` / `elevatedAdded`, the scrolling `team-files-body` has a `:focus-visible` ring, Approve unlocking after the end of the list is announced once (`APPROVE_UNLOCKED_TEXT` through the frame's `tray-announce`), and the applied notice's Undo baseline is keyed by project. Unit-tested; the announcement and the body focus ring are not asserted by e2e. Not re-walked by eye; light theme card seen only through the e2e's geometry.
- From GitHub start (walk and notes `docs/design/ux-review-clone-start.md`): third New project segment, code projects only. `components/dashboard/RepoStartPanel.tsx` (`repo-start-panel`; fields `repo-source`, `repo-source-error`, `repo-mode-clone`, `repo-mode-fork` (inert, not disabled, with `repo-fork-reason`), `repo-fork-preview`, `repo-tools-recheck`, `repo-gh-command`, `repo-gh-copy`, `repo-git-missing`, `repo-parent`, `repo-parent-browse`, `repo-folder`, `repo-target-line`, `repo-destination-problem`, `repo-destination-error`; step `repo-clone`, `repo-clone-why`, `repo-clone-progress`, `repo-clone-progress-label`, `repo-clone-cancel`, `repo-clone-error`, `repo-clone-cancelled`; result `repo-cloned-line`, `repo-fork-result`, `repo-config-line`, `repo-clone-another`). Pure logic `lib/repoStart.ts` (the destination join, what blocks Clone, `forkAvailability` / `effectiveMode`: the button never names a fork that cannot run, `nextAnnouncement`: each phase and each 25%, `isDestinationRefusal` reads main's sentences because the contract has no error kinds, so keep its list in step with `checkDestination`, `repoConfigLines`: describes the files only and promises nothing about a gate). The renderer sends the typed `source` and never builds a URL. The folder name follows the address only through `followFolder`: not once the user typed one (`folderEdited`), not while the folder field has the cursor (its display is held and the name arrives on blur), only for the current address, and it writes `folder` alone. `lib/repoCloneSession.ts` holds the clone outside the form (`useRepoSession`, in memory, one per window): an in-app view change does not cancel it (main cancels only on a closed, crashed or reloaded window), so the form parks its draft when it unmounts during a clone and `hasParkedDraft` brings the dialog back with the progress or the result. `NewProjectForm` feeds one `checkPath` from the typed path, the target, then the clone (the check is keyed on which, because a clone changes what is at the same path); before the clone only "already a project" reads from it. After success the normal tail appears, with "Clone a different repository" (the folder stays). Closing keeps the folder; the reopened form offers it (`repo-offer`, `repo-use-cloned`, `repo-use-cloned-dismiss`). `NewProjectDialog` asks through `useConfirm` before Esc, Cancel or the close button stop a clone (`repo-clone-stop-confirm`, `ConfirmOptions.cancelLabel` "Keep cloning"). Existing code's folder field offers `repo-bridge` / `repo-bridge-clone` for an address. One polite region for the whole form: `new-project-status` (progress, the setup choice appearing). Submit row sticky in the dialog and the inline form; the clone step's block (`repo-action-block`: refusal, failure and stopped lines above the button, so no error can sit under a sticky row, walk-2 H1) sticks just above it at `--form-submit-h`, which `NewProjectForm` measures from the submit row; after a clone the form scrolls the cloned line to the top of its scroller and the setup choice above the sticky rows (focus stays on the cloned line, walk-2 M3); `repo-gh-install-link` makes cli.github.com a real link; under 720 px of height a form showing the panel drops the kind cards' descriptions. `Button` takes `id`. Destinations must sit outside `<userData>/data`, so e2e uses a folder beside the data dir. e2e `e2e/clone-start.mjs` (in e2e:free, mock, flips `ORGAI_MOCK_GH` / `ORGAI_MOCK_GIT` in main through `app.evaluate`). Not driven: the native Browse picker, Copy's clipboard result, a real gh or a real remote, screen reader output, macOS and Linux. Not built: "Use it" for a folder that already holds the same repository (not in the contract). A running clone that finishes while the user is elsewhere says nothing until they are back on the Dashboard. The trust gate on repository config is a separate brief; a run on a cloned folder still loads its config (ARCHITECTURE.md Risks).
- Folder config trust (renderer): `components/settings/FolderTrustSection.tsx` (Settings > Permissions, `folder-trust-section`, `folder-trust-status[data-state]`, `folder-trust-review-open`) opens the review `Dialog` `folder-trust-dialog` (commands, MCP servers, env with routing flagged, allow rules with refused marked, other settings, files with `digested`; plain text only, hidden characters written out and badged, `Masked` badge, `folder-trust-truncated`, `folder-trust-unreviewable` with no Accept). Accept (`folder-trust-accept`) is offered only after the review was re-read since the dialog opened and sends that review's digest; a failed `setTrust` re-fetches and shows `folder-trust-stale` (digest moved) or `folder-trust-error`; a failed read shows `folder-trust-load-error` with Try again; Revoke `folder-trust-revoke` while trusted. `useFolderTrustReview` fetches lazily, only for a code project with `folderConfigTrust`; pure logic in `lib/folderTrust.ts`. `FolderTrustNotice` (`folder-trust-notice`, Review / Dismiss per project + digest in localStorage; text from `folderTrustNoticeText`: "This folder came with its own agent settings (1 command rule, 1 server). Agents ignore them until you review and allow them.", counts without OrgAI's team files) sits on the New run page, never blocks Start, and Review opens the Permissions pane with the dialog. Walk-2 fixes: the same file exports `FolderTrustPointer` (`topbar-folder-trust`, a quiet info badge in the project topbar on every project view while the state is untrusted or changed, not dismissable, re-reads the folder on a view change so 'changed' shows) and `FolderTrustCardLine` (`perm-trust-line` + `perm-trust-review`, one line inside the permission card's glance under the location: "This folder's own settings are ignored right now." + Review). The review dialog gives each section a one-line summary (`REVIEW_SECTION_SUMMARY`, `folder-trust-section-summary`), titles in the present tense once allowed ("adds"), groups `.orgai/` files as "OrgAI team files (reviewed in Team)" (`teamFiles`, no per-file badge; the Team tab's team files gate owns them), reads file badges as "Allow covers this file; a change asks again" / "Instructions only; changes don't ask again", and has one "Show all text" toggle per file section (`folder-trust-text-toggle`) instead of a button per file. The Permissions rules summary no longer carries the trust sentence (the row below says it). RepoStartPanel's repoConfig lines say agents will not use the folder's settings until allowed. The saved rules panel has a "Not used" group (`rules-ignored`, `rule-ignored-row`, `rule-ignored-remove`, none for a `cut` rule); `settingsApplyNoteFor(kind, projectRulesLocation(project))` fixes the ProposalCard copy for projects whose rules live in OrgAI. e2e `e2e/folder-trust.mjs` (in e2e:free; mock `mock-org/with-agents`, `[mock:folder-config]`, both sizes and themes, Accept, Revoke, stale, changed, ignored rules). e2e also drives the topbar pointer on four views at both sizes, the card line and its Review link, 'changed', Stop using these settings and the Not used group. Not driven: unreviewable / truncated / masked states and the team files group (the fixture has none; unit-tested), a Tab-key walk from the sidebar, a re-walk after the walk-2 fixes (`docs/design/ux-review-clone-start-2.md`; open there: M4, the Import dialog defaults to Replace the chart, and first-launch M4 scroll at 1024x640).
- UI overhaul project settings and templates (main; contract in `shared/types.ts` "UI overhaul runtime support"): `ProjectStore` cleans `maxDailyUsd`, `maxMonthlyUsd`, `onSpendLimit`, `maxAgentsPerRun`, `schedulesNearPlanLimit`, `mainBranch`, `requireTestsPass`, `testCommand`, `keepFailedBranchesDays` and `Role.maxConcurrent` / `knowledgeWrite` on read and save (`cleanProjectLimits`, `cleanRoleLimits`; an invalid value is dropped, never defaulted). Spend and command settings are the window's: team files carry none (unknown `team.json` keys are ignored, `settingsFromDoc` keeps the stored values), `PROJECT_SETTINGS_PROPOSABLE_FIELDS` and `SetupService.applyProposal` name none, and `projects:save` from any surface but the window is refused (`scope_denied`, `host/projectSaveGuard.ts`) when it would raise or remove a daily / monthly cap, turn `schedulesNearPlanLimit` on, or change `onSpendLimit`, `requireTestsPass` or `testCommand`; lowering a cap passes. Tests: `store/projectsLimits.test.ts`, `host/projectSaveGuard.test.ts`, `teamFiles/overhaulBoundary.test.ts`, `setup/settingsProposalBoundary.test.ts`. Templates: `templates:list` answers `TemplateService.listWithBuiltIns()` (the two built-in starting teams `builtin:code` / `builtin:engagement` first, built from `defaultRoles` / `engagementRoles` in `setup/builtinTemplates.ts`, never stored, not counted against the cap); `list()` stays the saved ones (kit, Architect). `remove` refuses a built-in; `duplicate` copies any template as "<name> copy"; `appliedCount` is kept in `templates.json` (saved entries, plus `builtInApplied` for the built-ins), counted per successful `templates:apply`, missing = unknown (a project created from a template is not counted). `about.ts` builds the support text, the report-a-problem URL and the licence candidates (unit-tested; the `LICENSE.electron.txt` name next to the executable in a packaged build is from memory of electron-builder output, not checked on a pack). The schedule "near the plan limit" skip does not exist in `schedules/` (`usage-limited` is never recorded), so `schedulesNearPlanLimit` has no consumer yet.
