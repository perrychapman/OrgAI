# Permissions

Prompt fatigue (#14): allowed folders, rule matching, suggestions, and the permission card UI. Moved out of CLAUDE.md on 2026-11-07; see CLAUDE.md for the index.

## Main

- Permissions (prompt fatigue, GitHub issue #14; ARCHITECTURE.md "Permissions and prompt fatigue"):
  - Ignored saved rules: `permissions:ignored` (`window.orgai.permissions.ignored`, `listIgnoredRules`) lists rules `listRules` drops as `IgnoredPermissionRule { rule, reason, hiddenChar?, cut? }` (max 200, rule cut at 1,000 chars, OrgAI's own reason); `permissions:remove` deletes one by exact text, hidden characters included. No renderer yet; unit-tested only.
  - Allowed folders: `Project.allowedDirectories` (max 20, 1,024 chars each) are extra folders agents may read and
    edit like the project. ProjectStore drops on save and at boot (`cleanAllowedDirectories`, silent, logged at
    debug): relative, roots, UNC/device, the data dir either way, and through `runtime/allowedDirectories.ts`
    `allowedDirectoryRisk` the project or inside it, a folder containing it, home or above, and home config /
    credential / autorun folders (`HOME_CONFIG_DIRS` in permissionRules.ts: .ssh, .claude, .codex, .config,
    AppData/Roaming, .local/bin, Documents/PowerShell, browser profiles ...). projects:save returns the cleaned list.
    RunManager `resolveAllowedDirectories` repeats the rules at run start on real paths (both spellings of home and
    project) and warns per missing or dropped folder. Claude: `Options.additionalDirectories`; Codex:
    `sandbox_workspace_write.writable_roots`; never on trust-restricted runs.
  - Matching (ruleMatch.ts): `prefix:*` = `prefix *`; a `cd` into the project, a worktree or an allowed folder is
    free (lexical; MSYS `/c/` only for bash; win32 names ending in dot or space refused). Refused: pipes, redirects,
    `$(`, backtick, `&`, newline, unquoted `( ) { }` / `@(` / `@{`, a word-initial `@` only on PowerShell, typographic
    quotes and dashes, hidden characters in a rule or command. `programRunsProgram` (curated table in ARCHITECTURE.md)
    refuses, for every rule, options that run another program or read other config: npm-family `--script-shell` /
    `--node-options` / `--prefix` / `-C`..., go `-exec` / `-toolexec`, cargo `--config` / `-Z`, make `-f` / `SHELL=`,
    dotnet `-p:*Event=`, node `--import` / `-r` / `-e`, git global `-c` / `--git-dir`, `--config`, `--template`,
    `--output`, clone `-c`, branch `-D`, stash drop, and `PROGRAM_ENV` assignments (NODE_OPTIONS, GIT_*...); any `$`
    outside single quotes refuses the segment. Bash / PowerShell allow rules never reach the CLI (not in
    `options.allowedTools`, not in canUseTool `updatedPermissions`): the Claude PreToolUse hook is their only allow
    path, through `matchingRule` (reviewer-4 H-A, reviewer-5 H1). The one shell allow source the CLI reads itself is
    `<project>/.claude/settings.json` (`cliProjectSettings`: lstat, regular file, 256 KB, BOM, fail closed): any shell
    call the hook did not allow while that file holds a rule for the tool gets 'ask' naming the rule ("OrgAI:
    Bash(npm test:*) does not cover this command (it can run another program); asking"). Unit-tested; that a hook
    'ask' beats a settings.json allow rule is UNVERIFIED live (`scripts/smoke-permission-hook.mjs`, needs consent). Request cards flag, and project grants and Architect
    proposals never save, a prefix `isTooBroadPrefix` rejects (a quoted or `VAR=x` first word counts as too broad) (`tooBroadRuleRefusal`, the permissions:add wording). Only bare
    shells or shells in the exact `SYSTEM_SHELL_DIRS` are unwrapped.
  - Suggestions (permissionRules.ts): per segment, all or nothing, always covering the command; launchers two words
    (podman, nerdctl, kubectl, terraform, helm too), runner words and gh / aws / az / gcloud three; `isTooBroadPrefix`
    (writers, fetchers, config/eval pairs, container run / exec / compose / buildx / container, gh auth / secret,
    npm init / create, uv tool, interpreters) and blanket or destructive rules (git restore too) are never offered or
    saved, and permissions:add refuses them (`permissionAddRefusal`); folder checks fold case on darwin; a provider setMode survives only as acceptEdits. User-configured
    MCP servers get `mcp__<server>`, agent-installed ones exact tool rules. "Always allow for project" saves rules,
    the folders (ctx.allowDirectories) and acceptEdits only from 'default'. Codex file approvals in accept-edits modes
    accept only paths inside the free folders (lexical and real), never `.git` / `.codex` / `.agents` / `.claude`.
    permissions:add / remove inputs are rebuilt (`permissionRuleArgs`, rule <= 1,000 chars).
  - Mock: `[mock:fatigue]` (compound cd + npm test, a sibling-folder edit with setMode + addDirectories, a repeat
    pre-approved after the session grant); in-project edits are pre-approved in acceptEdits only.
  - Permission card, project button: `PermissionCard.tsx` renders "Always allow in this project" only when `scopeCopy(...).project`
    exists (`showProjectButton`); it is absent when the answer would save nothing (a mode-only suggestion outside
    "Ask before risky actions", or only deny / malformed suggestions), and then no "saves nothing" sentence exists anywhere
    (the Inbox, Live run and agent focus all render this one card). Display
    only: main still narrows. Checked by `permissionCopy.test.ts` and the "only when it saves something" section of `e2e/permissions.mjs`.
  - Terminal UI card (`src/cli/tui/decisions.ts`): key `a` follows the same rule through `projectScopeSentence`
    (`permissionCopy.ts`: `scopeCopy(...).project` with a known mode; with an unknown mode a mode switch reads "may
    switch") and is also hidden when `maxScope` is 'session' or 'once'. The confirmation question is that sentence
    ("Always allow for project: stops asking for "npm test" commands in this project?", "... switches this project to
    Edit freely, ask for commands?"), no longer "(saved to permission rules)". `TrayCard.projectMode` is the open
    project's `permissionMode` for a run of that project (`selectors.ts`), unknown for another project's run. The sent
    payload and the other keys are unchanged. Checked by `decisions.test.ts` and `DecisionTray.test.tsx`; the
    rules-request card ("Always grant these rules for the project (saved to permission rules)?") is unchanged.
  - Permission card, glance and unknown mode (review fixes 4): with no project button the glance carries the session sentence
    (`perm-scope-session`, also in compact where the helper is hidden) and the helper under the buttons then shows the once line, so
    the session sentence appears once. "Allow for session" shows only when `copy.session` exists (a deny-only or malformed suggestion
    gets Allow once and Deny; main's `applyAllowScope` would still return those suggestions to the session for a session answer, so
    the button was never useful). A real project missing from the renderer store passes `modeUnknown` to `scopeCopy`: a mode-only
    card keeps its project button with "may switch this project's permission mode" (main decides); virtual projects never do.
  - Verified by unit tests, the mock and e2e/permissions.mjs. Unverified live: additionalDirectories making cds and
    edits free, session setMode / addDirectories from canUseTool, the CLI's per-segment matching agreeing with ours,
    a restarted query picking up new additionalDirectories, Codex writable_roots and its file-approval wire shape.
- Auto mode classifier and spawn cost (SDK 0.3.318, Claude Code 2.1.318; checked 2026-11-10 with
  `scripts/smoke-automode-classifier.mjs`: `--stub <scenario>` is zero spend against a local Messages stub, `--live`
  spends a few cents; plus the bundled CLI's code, read with an mmap search, and the performance lab's phase1 metering):
  - The extra no-tools request after each spawn is the auto mode classifier's spawn-time check: debug log
    `[Stall] classifier_request_started ... tool=Agent ... stage=xml_s1`, one user message (`<transcript>` of the
    session's user prompts and tool-call inputs, then the action), stop sequence `</block>`. Verified live and in the stub.
  - Normally the API judges tool calls itself (`safeguard_results` in the main response, no extra request). A
    PreToolUse `updatedInput` that changes an Agent call voids that verdict: "[server-classifier] Agent: after the
    server reviewed the response a hook rewrote this call's input ... the local classifier judges this one call". The
    CLI then sends its own billed request. OrgAI's spawn hook almost always changes the call (`name` handle, model,
    effort, isolation, prompt), so every OrgAI spawn pays for one. An `updatedInput` equal to the input did not trigger
    it (live run A). Verified live (run B). Other tools (Bash, Write, SubagentHandback) showed no extra request live
    or in the lab.
  - Model order (CLI code; the live and stub runs confirm each branch named): server config
    (`tengu_auto_mode_config`, first-party login: `claude-sonnet-5[1m]` live) > `CLAUDE_CODE_AUTO_MODE_MODEL` > a
    usable `ANTHROPIC_DEFAULT_SONNET_MODEL` > `claude-sonnet-5` (the documentation's "Sonnet 5", tried once as a
    probe) > the session's main model once that probe failed with anything but a 401. The CLI refuses
    `claude-sonnet-5-5`, `claude-opus-5-5` and `claude-opus-5` as the classifier, both as `CLAUDE_CODE_AUTO_MODE_MODEL`
    ("the API's safeguards refuse the classifier's escalated check on it") and as `ANTHROPIC_DEFAULT_SONNET_MODEL`.
  - Why the lab saw Opus: its connection set `ANTHROPIC_DEFAULT_SONNET_MODEL=claude-sonnet-5-5` (refused). The probe
    went to `claude-sonnet-5`, which the lab relay answers with HTTP 400 and records nothing (`phase1_campaign.py`
    allow list). The CLI then used the root's `claude-opus-5-5` for the rest of the session. The stub reproduces this
    exactly. A proxy that serves `claude-sonnet-5` gets it (stub).
  - `CLAUDE_CODE_AUTO_MODE_MODEL` is ignored on a first-party login because the server-configured model wins (live
    run A). On a proxy it works for an accepted model (stub: `claude-haiku-5-5`) and is ignored for
    `claude-sonnet-5-5`. A usable everyday-tier id already reaches the classifier through
    `ANTHROPIC_DEFAULT_SONNET_MODEL`, which OrgAI sets. So OrgAI does not set the variable.
  - Size: the classifier's own system prompt is about 138.5k to 140.2k characters (debug `sys=`; about 46k to 48k
    tokens, which matches the lab's 48.9k). The transcript part is user prompts and tool-call inputs only: no OrgAI
    system prompt, tool results or assistant text. OrgAI's share is its brief, harness user messages and spawn
    prompts. In the lab, every call wrote 47k to 49k tokens to the cache and read at most 5.8k. Why the cached prefix
    was not reused is unverified.
  - Its usage is missing from the result's `modelUsage` and `total_cost_usd` (live run B and the stub), so OrgAI's
    cost figures leave it out.
  - Subagent end: the CLI's hand-off review is skipped when the subagent ends with SubagentHandback (handback `send` /
    `flagged`, CLI code), which OrgAI roles do. The SubagentHandback call itself is judged like any tool call (the
    server's verdict, or a local request when there is none, stub). A subagent that acted and ended with plain text
    got a local review in the stub. Documented but not seen in OrgAI runs: "reviews its work and its final report"
    (Unverified for OrgAI's path).
  - Spawns without a rewrite (2026-11-10; `claude.ts` spawn hook, unit tests "a well-formed spawn needs no rewrite" in
    `claude.test.ts`; the hook's `{}` is verified by unit tests only, its effect on the classifier rests on live run A):
    the role prompt of every Claude role with reports names the Agent call fields the hook would otherwise write
    (`prompts.ts` `spawnCallText`, each report line carrying its limits, `spawnLimitMark`: "up to sonnet / high",
    "fixed", "worktree", "foreground"); an automatic report's definition carries the effort an unrequested spawn
    resolves to (`definitionEffort`); and the hook leaves a value that runs the same anyway (an alias of the resolved
    tier whose model equals the unwritten one, an effort equal to what runs, `run_in_background: false` already set, a
    writer's own `isolation: "worktree"`, which is tracked for integration like a harness-set one). A clamp, a missing
    `name`, a knowledge block and a value the resolver moves still rewrite, and so does an `isolation` the call wrote
    where the harness sets none (a reader, a project that does not isolate, a parent without a worktree): it is
    removed, because a worktree the harness does not track is never merged back. Each rewritten spawn logs one info line
    "Spawn of <slug> rewritten by the harness (<reasons>) ...", reasons from name, isolation, model, effort, prompt,
    background, drop; `stop()` logs "Spawns: N, rewritten by the harness: M (<reason> <count>, ...)". The stub cannot
    show the difference: without a server verdict (`server_no_result`) the CLI classifies every call locally.

- Auto mode denials (2026-12-03; `runtime/deniedCalls.ts`, Claude adapter `permissionDenied`, mock `[mock:auto-denied]`):
  when Claude's auto mode classifier blocks a tool call, OrgAI raises the request_permission_rules card itself instead
  of relying on the agent to call `request_permission_rules`.
  - Signal: the stream message `SDKPermissionDeniedMessage` (`type 'system'`, `subtype 'permission_denied'`; SDK
    0.3.331 `sdk.d.ts`), which carries `decision_reason_type`, `decision_reason`, `agent_id` and `tool_use_id` but no
    input. The input, agent and cwd come from the call's PreToolUse sighting (`deniedSightings`, newest 200, keyed by
    tool_use id), recorded only after every PreToolUse deny gate let the call through (spawns and harness tools are
    never recorded). A sighting keeps only `sightingOf`'s fields (command, url, file_path, notebook_path, path, pattern,
    query; strings only, never Write / Edit contents), each at most 4096 chars; a longer one is cut and marks the
    sighting `oversize`, which offers no rule. PostToolUse deletes the sighting of a call that ran. No sighting: no rule
    is offered. The `PermissionDenied` hook is not used: it lacks the reason type,
    and blocking in it for a user answer would rely on hook timeouts nobody has verified. So the card is raised
    asynchronously; the denial reaches the model as usual and the answer follows. Checked from the typings only; that
    the CLI emits the message for classifier denials in OrgAI's setup (canUseTool present) is UNVERIFIED live, and the
    SDK calls the message best-effort (`result.permission_denials` is authoritative but has no reason type, so it is
    not used).
  - Decision (`decideDeniedCall`, pure): card only for reason type `classifier`. Never `mode` (dontAsk), `rule` (a deny
    rule is the user's word), an unknown or missing type, or `asyncAgent`: that type replaces the ask's own reason, so
    the ask may have come from a safety or working-directory check that wants a per-call answer, and a standing rule
    from a harness card would turn it into a blanket allow. Never on an exec run (`overrides.execMode`), a
    trust-restricted run, a run without `requestPermissionRules`, for `mcp__orgai__*`, spawn, agent-network or
    session-control tools, or a call the self-control gate refuses. Rules: `chooseSuggestions` with no provider
    suggestions (per-segment shell prefixes, `mcp__<server>` for user-configured servers, exact tool rules for
    agent-installed ones, the bare name for other tools, never an edit rule); every rule must be valid, not blanket, not
    too broad and not destructive. One exception (review fix 2026-12-04, High): a plain push gets an EXACT rule
    (`plainPushCommand` / `isPlainPushRule`): `git push`, `git push <remote>` or `git push <remote> <branch>`, words
    split on single spaces, the remote letters / digits / `_` / inner `-` only, the branch the same plus inner `/` and
    `.` (never leading, doubled or trailing). Anything else (a flag such as `-f`, `--force`, `--force-with-lease`,
    `--mirror`, `--delete`, `--receive-pack=<cmd>`, `--exec=<cmd>`; a refspec `a:b`, `:b`, `+b`; a URL or path remote;
    quoting, escapes, odd spacing, a third word) gets no card. Never a `git push` prefix rule: `Bash(git push:*)` would
    cover all of those. Exact rules match by body === segment (ruleMatch.ts), so a granted `Bash(git push origin dev)`
    never allows `git push origin dev --force` or `git push other dev`. RunManager shows the rule flagged. The set must
    cover the command under the matcher. Otherwise no card.
  - Fatigue limits: one card per rule set per run, a denied set is never asked again, one open card per agent,
    `DENIED_CALL_CARD_CAP` 12 cards per run. A classifier denial with no card writes one quiet harness row on the agent
    ("Auto mode blocked the agent's call Bash "rm -rf build". No rule could be offered for it, so OrgAI did not ask.",
    or the denied / already asked / card open / cap / held variants). An agent's own `request_permission_rules` is
    refused at PreToolUse (`stateCovering`) only when its set equals a set an auto mode card asked about (open: wait;
    denied: do not retry; granted: retry) or is a subset of an open or granted set; never because it is a subset of a
    denied set (a narrower request after a denial is a new question for the user). Rules are compared normalised
    (`normalizeRule`: `Bash(npm test *)` is `Bash(npm test:*)`, trimmed).
  - Held runs: while the session is held for the user (interrupt, window-share cap; the same test every harness notice
    uses), on a usage limit (the adapter's `limited`, RunManager's `limitHold`) or ending, no card is raised and no turn
    started; the quiet row says "The run is paused for you, so OrgAI did not ask; add a rule in the rules panel if the
    call is needed." An answer to a card raised before the hold goes through `holdNotice` (kept for the user's next
    message), as before.
  - Card text: "Auto mode blocked this call. <agent> asked to run <tool> "<command, one line, at most 120 chars>" (the
    agent's command, quoted as written). Auto mode's note (provider text, not OrgAI's): "<reason>"". The agent's
    command and the provider reason are untrusted: ANSI / OSC sequences, C0 / C1 controls, zero-width and bidi
    characters removed, one line, bounded (command 120, reason 200 chars), double quotes turned into single ones so the
    quote cannot be closed early. Every harness message quotes the command the same way (`<tool> "<command>"`). One info
    log line per raised card ("Asked the user about a call auto mode blocked for <agent>: <rules>").
  - Answer: a grant is a run (or project) rule that RunManager puts in `allowedRules()` before the promise resolves, so
    the retried call is allowed by the PreToolUse rule allow, after every deny gate (self-control, build config,
    reference folders, MCP grants, Skill gate...). The root gets a harness message (`notifyOrchestrator`; held runs keep
    it for the user's next message): "The user allowed <rules> (this run only). Retry the blocked call now." or "...
    denied ... Do not retry the call or work around the denial ... The user's note: "<note>"" (the user's deny message,
    cleaned to one line, at most 300 chars, quotes made single; left out when empty). A report gets the same text as
    PreToolUse `additionalContext` on its next tool call (UNVERIFIED live that it reaches the subagent; SubagentStart
    and PostToolUse additionalContext are verified, sdk-facts.md) plus a row, and its orchestrator a harness message
    with the same scope wording and note.
  - Scope of a push grant: the rules card has no scope cap (`PermissionRuleRequest` has no `maxScope`), so the user may
    answer "for this project". RunManager.decideRules then writes the exact push rule to the settings file, but
    `isUnsafeAllowRule` classes `git push` as destructive, so `readableRule` / `listRules` drop it on every later read:
    it is in force for this run only. The answer text says so (`grantScopeText`): "granted for this run (OrgAI does not
    keep push rules for a project)"; other rules in the same set say "(saved for this project)". OPEN: a `maxScope` on
    rule cards (shared types, RunManager, renderer and TUI cards) so a push card offers run scope only and nothing is
    written to the file; routed by the lead, not done in the adapter.
  - Unicode whitespace (review M1, 2026-12-04): JavaScript's `trim()` / `\s` drop U+0085, U+00A0, U+1680,
    U+2000-U+200A, U+2028/2029, U+202F, U+205F, U+3000 and U+FEFF, a shell does not split on them, so
    `git push origin<U+00A0>` used to trim to `git push origin` while git got the remote word `origin<U+00A0>` (a local
    path). Now `ruleMatch.ts` `shellRulesFor` refuses a command holding any of them (like a hidden character) and ignores
    a rule holding one (`hasUnicodeSpace`), for every shell rule, exact or prefix, in every adapter; `ruleCoversButRefused`
    still reports such a command as covered-but-refused, so the Claude hook asks instead of leaving it to the CLI's own
    match. `plainPushCommand` takes printable ASCII only (`/^[\x20-\x7e]+$/`) with no leading or trailing space, and
    `deniedCallOffer` offers nothing for such a command. `sanitize.ts` is unchanged (its hidden-character set serves names,
    URLs and other fields where a no-break space is legitimate).
  - Repository facts for a push (review M2, 2026-12-04; `runtime/pushFacts.ts`, `PushFacts` / `plainPushTarget` /
    `plainPushDir` in `deniedCalls.ts`, which stays pure): a plain push is only as narrow as the repository's git config,
    so the exact push rule is offered only when facts read in the push's folder keep it plain. The folder
    (`plainPushDir`) is the hook's cwd moved by free `cd` segments; it is unknown (no push rule) when pushes run in
    different folders or an earlier segment may change the directory, environment, branch or config (`pushd`, `export`,
    an assignment, `$env:`, `git config` / `remote` / `checkout` / `branch` / `-C` and every git verb outside add, commit,
    status, diff, log, show, fetch, merge, rebase, tag, stash, rm, mv, restore, rev-parse). The adapter reads, only for a
    classifier denial of a plain push on a run that is not held, with two parallel `execFile` calls of the absolute git
    binary (no shell): `git symbolic-ref --quiet HEAD` (exit 0 branch, 1 detached, else no facts: not a repository, or
    one git refuses for its owner) and `git config --null --get-regexp ^(remote|url|push|branch|submodule)\.`, each with a
    2 s timeout and a 64 KB output cap (at most 500 entries), `HOSTILE_CONFIG_OVERRIDES` as defence in depth, and the
    environment the adapters' own git calls use (`scrubControlEnv(process.env)`) plus no prompts and no optional locks.
    Unlike the merge (`NEUTRAL_ENV`) it reads the EFFECTIVE config on purpose: system, global, repository, worktree and
    inherited `GIT_CONFIG_*` command scope, includes followed, because the agent's push sees all of them. No card, the
    quiet row "OrgAI could not confirm this is a plain push to a configured remote (from the repository's git config), so
    it did not ask." when: no facts (not a repository, git missing, timeout, output too long, facts from another folder);
    the remote word is not a configured remote with exactly one `remote.<name>.url`; that remote has `mirror`, `push`,
    `pushurl`, `receivepack` or `vcs` set, or a remote-helper URL (`x::y`); any `url.*.pushInsteadOf`, or a
    `url.*.insteadOf` whose value prefixes the remote URL; `push.recurseSubmodules` other than check / no, or
    `submodule.recurse` set true; and for `git push` / `git push <remote>` (no branch word) a detached HEAD, a
    `push.default` other than simple / current / upstream / tracking / nothing (so `matching` refuses), or an upstream
    that is not one configured remote plus one `refs/heads/<plain branch>`; a bare `git push` also refuses
    `branch.<b>.pushRemote` and `remote.pushDefault`. If every other part of the command could be offered, the whole set
    is withheld (never offered without the push rule). The card's reason line gains (wording since B3 / B5 below) "The
    push updates "<branch>" on remote "<name>" at "<host/path>" (read from the repository's git config); the repository's
    own git hooks run on a push." before the provider's note: host and path only, no userinfo,
    port, query or fragment (`pushUrlDisplay`), cleaned like other untrusted text, quoted, at most 160 chars. Ordering
    (Claude): `permissionDenied` takes the sighting at once and queues the decision (`deniedQueue`), so denials are
    decided one at a time in arrival order, facts are awaited inside the queue and decide plus `ledger.opened` run in one
    synchronous step: two denials for the same rule set arriving together raise one card. The hold test is read again
    after the facts. The mock passes stub facts (`mockPushFacts`: origin
    `https://mock-user:mock-token@example.invalid/mock/repo.git`, dev tracking origin/dev; the card shows
    `example.invalid/mock/repo.git`) and runs no git; a tool step with `autoDeniedPush: 'not-plain'` adds a pushurl.
  - Push card review fixes (2026-12-04, Reviewer B1-B6, all narrowing; `deniedCalls.ts`, `pushFacts.ts`, Claude
    `permissionDenied` / PreToolUse, mock `autoDeniedCall`):
    - B1 time of check: a raised card's confirmed targets (`ConfirmedPush`: exact rule, real path of the folder the
      facts were read in, remote, configured URL, destination branch and, for `git push` / `git push <remote>`, the
      checked-out branch) are kept in the session when the card is raised (so no call can use the granted rule before
      its target is kept) and dropped on a deny or a failed card. When a rule would allow a later call, PreToolUse
      (`pushTargetChange`) reads the facts again for every plain push segment whose exact rule has a confirmed target
      (same helper, timeout and caps) and hook-allows only when `confirmedPushStillHolds` (same real folder, same
      remote, configured URL, destination and branch, still plain). Otherwise no hook allow: one quiet row "OrgAI did not
      apply <rule> to the agent's call ...: the push target changed since it was approved (or could not be read again),
      so the call went to the normal permission flow.", then the normal flow (cliShellAskReason, mode, classifier,
      canUseTool card); a later `permission_denied` for that call writes no second row and raises no card (the set is
      already granted in the ledger). A folder that cannot be told (a context-changing segment) or unreadable facts
      count as changed; a subfolder of the same repository has another real path and is refused too. No check (and no
      git) when no push card was granted in the session; for other commands it is pure string work
      (`plainPushSegments`). A plain-push exact rule without a confirmed target in this session (the agent's own
      request_permission_rules card, a session rule, a run grant made before this session such as a continuation) is
      matched as before, with no target check: allowed by the rule alone. Saved project files and the rules panel never
      hold one (`allowRuleRefusal` refuses `git push`, `listRules` drops it).
    - B2: the config read also covers `core`, `credential`, `http` and `gpg` (same 64 KB / 500-entry caps; past them no
      facts). OrgAI's own `-c` overrides in those sections are not passed to the config read (`CONFIG_READ_OVERRIDES`:
      a `-c` value is command scope and would read as the repository's, e.g. `core.sshCommand=false`); the
      `symbolic-ref` call keeps all of them. Not plain when set: `core.sshCommand`, `core.gitProxy`, any
      `credential[.<url>].helper` starting with `!` or naming a path (a `/` or `\`, a drive letter, `~` or `.`; so
      a Git for Windows helper configured by full path gets no card), `http[.<url>].proxy`, any `remote.<n>.proxy`,
      `http[.<url>].sslVerify` false, `gpg[.<fmt>].program`, `gpg.ssh.defaultKeyCommand`, `push.gpgSign` other than
      false. Remote URLs: only https, http, ssh, git and file schemes, scp-like `[user@]host:path` and plain local paths
      (`git+ssh://`, `foo://`, `x::y`, `user@host` refuse).
    - B3: `push.pushOption` or `push.followTags` set (any value) refuses. `git push` / `git push <remote>` need
      `branch.<current>.merge` = `refs/heads/<current>` (the destination is the checked-out branch's own name);
      `git push <remote> <branch>` refuses under `push.default` upstream / tracking when `branch.<branch>.merge` is
      another ref. The card says `The push updates "<branch>" on remote "<name>" at "<host/path>" (read from the
      repository's git config); the repository's own git hooks run on a push.` (B5: the hooks clause).
    - B4: the host is shown in full (after `domainToASCII`: punycode for an international name, also for ssh / git /
      scp-like forms) and only the path is cut to the 160-char bound; no card when the host is not printable ASCII after
      `domainToASCII`, contains a quote or backslash, or is longer than `PUSH_HOST_MAX` (100).
    - B6: the adapter decides once without facts first; only the "could not confirm" answer (`deniedCallNeedsFacts`) leads
      to reading facts, and `decideDeniedCall` now checks the ledger (denied, asked, open card, cap) before the
      unconfirmed-push row, so git is never spawned for a rule set already asked, denied or capped.
    - Checked by `deniedCalls.test.ts` "push card review fixes (B1-B6)", `pushFacts.test.ts` (real temp repository:
      core / credential / http / gpg / push.* refusals, the widened sections counting toward the entry cap, realDir,
      no OrgAI `-c` values read), `claude.test.ts` "B1" (fake query: unchanged target allowed after a re-read, URL
      changed, credentials changed, branch switched for a bare push, other cwd, cd into a subfolder, a different real
      path, unreadable and no-longer-plain facts not hook-allowed with one row and no second row on the later denial,
      no facts read for other commands or a push rule with no confirmed target) and "M2 ordering" (no facts for a set
      already asked), `mock.test.ts` (`autoDeniedPush: 'moved'`) and `e2e/permissions.mjs` (the new card text).
      Live Claude behaviour of the fall-through (what the CLI does with `{}` for the call after the row) is UNVERIFIED.
  - PostToolUseFailure (review L1, 2026-12-04): a call that ran and failed reaches `PostToolUseFailure` instead of
    `PostToolUse`; the adapter now registers that hook and it deletes the call's sighting too (nothing else). That the
    CLI never fires it for a permission denial comes from the typings (`duration_ms` "excludes permission-prompt time")
    and sdk-facts.md check 16 (a deny-rule denial fired no hook); for a classifier denial it is UNVERIFIED live (if it
    did fire first, the card for that call would be lost, never widened).
  - Checked by `deniedCalls.test.ts` (every rule above: plain push forms get the exact rule, 37 flag / refspec / URL /
    path / quoting / spacing forms get none, a granted exact rule never covers `--force` or another remote, stateCovering
    equal / subset / normalised, held note, sightings capped, scope and deny-note texts, sanitising), `claude.test.ts`
    "auto mode denials" (fake query: exact card, grant then PreToolUse allow of that push only, project answer worded as
    run only, the held run raising no card and pushing no input, sightings without Write contents, cut and dropped at
    PostToolUse, none for mode / rule / asyncAgent / missing type, exec runs or no requestPermissionRules, quiet rows,
    dedupe and no re-ask after deny with the user's note passed on, the agent's own re-ask refused, the cap, a report's
    answer on its next call, and granted rules never letting an `orgai` command or a control-file path past the
    self-control gate), `mock.test.ts` "[mock:auto-denied]" and the auto mode section of `e2e/permissions.mjs`.
    Review fixes of 2026-12-04: `ruleMatch.test.ts` "M1" (trailing, inner and leading U+00A0, U+3000 and other Unicode
    spaces on exact and prefix rules never match, in the command or the rule; plain ASCII unchanged), `deniedCalls.test.ts`
    "M1" and "M2" (no card for those; every not-plain config case above gives the push-unconfirmed row; plainPushDir;
    URL display without credentials), `pushFacts.test.ts` (a real temp repository: plain gets the card, pushurl / push
    refspec / mirror / receivepack / pushInsteadOf / `push.default=matching` / an unknown remote do not, a global-config
    pushInsteadOf and an inherited `GIT_CONFIG_COUNT` pushurl are read, detached HEAD, no repository, missing git binary
    or folder give no facts; the timeout path is not driven), `claude.test.ts` "M2" (not plain and unreadable facts give
    the row, facts read only for a classifier denial of a plain push, two denials for one push while facts are read
    raise one card and later denials keep arrival order, a run held while facts are read gets the row) and "L1"
    (PostToolUseFailure drops the sighting), `mock.test.ts` (the card names `example.invalid/mock/repo.git` without the
    token; `autoDeniedPush: 'not-plain'` gives the row) and `e2e/permissions.mjs` (the card names host and path, no
    credentials).
    `e2e/permissions.mjs` covers the card and grant mechanics only: the mock waits for the answer and retries itself,
    while the real adapter does not wait (the denial reaches the model at once) and depends on the model acting on the
    later harness message. Live Claude behaviour (whether and when the CLI sends the message, the model retrying after
    the harness message, hook additionalContext on a subagent's call) is UNVERIFIED; no smoke script was run (it would
    spend tokens).
  - Mock: `[mock:auto-denied]` (work runs, default script): the root's `git push origin dev` is blocked
    (`MOCK_AUTO_DENIED_MESSAGE`), the same decision raises the card with the exact rule `Bash(git push origin dev)`;
    grant: the retry runs and the second, identical push runs at once; deny: the second push is blocked again with the
    "did not ask again" row. Either way the last step, `git push origin dev --force` (`MOCK_AUTO_DENIED_FORCE_COMMAND`),
    is blocked with the "No rule could be offered" row and never prints `MOCK_AUTO_DENIED_FORCE_RESULT`. The card's
    reason names `updates "dev" on remote "origin" at "example.invalid/mock/repo.git"` and the hooks clause from the stub
    facts (`mockPushFacts`, `MOCK_PUSH_REMOTE_SHOWN`; no git runs). A tool step with `autoDeniedPush: 'moved'` (origin
    at `MOCK_PUSH_MOVED_URL`) after a grant gets the "push target changed" row and the denial (B1). Deviation: the mock
    waits for the answer.

- UI overhaul facts on the permission request (`docs/design/ui-overhaul/impl-runtime.md`; unit-tested, live providers
  unverified):
  - `PermissionRequest.requestedAt` (when it was raised; the card shows "Raised <date>" / how long it has waited) and
    `priorAllows` (`runtime/allowCounter.ts`): the number of times the user answered "Allow once" for the same rule on the
    desktop, keyed by the allow rules of the card's own suggestions (falling back to `permissionRules.ts` keying). Stored
    in `<data>/projects/<id>/allow-counts.json` as version 2 (SHA-256 of each key, at most 500 keys, counts capped at 9999;
    a version 1 file is hashed and rewritten on first read). Absent when unknown; the card then shows nothing, never
    "0 times". Session grants and "Always allow" answers do not count. Tests: `allowCounter.test.ts`.
  - There is no undo of an answered permission, question, proposal or merge (agents act on it at once). Only a saved
    "Always allow" rule can be removed, through `permissions.remove`; session grants live inside the adapter session and
    have no revoke path.
  - The permission mode cards in Settings preview a mode on arrow keys and save only on Enter, Space, click or "Use <mode>";
    Bypass asks first on every save path. Their effects table wording is checked against `claude.ts claudePermissionMode`
    and `codexProtocol.ts policyFor` (one Reviewer High, "dontAsk overstated safety on Codex", was fixed).
  - The test gate and its command are not permission rules: `requireTestsPass` / `testCommand` can only be changed from the
    desktop window (`host/projectSaveGuard.ts`).
  - Who may approve a limit change: a decision from `cli`, `tui` or the headless policy (`decidedBy` into
    `SetupService.applyProposal` `nonDesktop`) on a settings card that raises or removes `maxBudgetUsd` or an explicit subagent
    limit, turns Review merges off, or on an org chart card that drops or replaces a role carrying `maxConcurrent` or
    `knowledgeWrite: false`, comes back as a revise with the window-only sentence and saves nothing. The window is unchanged.
    Tests: `setup/settingsProposalBoundary.test.ts`, `host/projectSaveGuard.test.ts`.
  - The permission mode names in the renderer (mode cards, run settings, settings proposal card, first launch) come from `lib/permissionWords.ts` (title first, the exact engine
    name as secondary text).
  - The merge gate runs after the user's review approval and merges the reviewed commit with hooks off and the user's global
    git configuration ignored (core-runtime.md "Behaviour changes for existing users"); a hook the repository relies on for
    merges (git-lfs, secret scanners, signing prompts) does not run for OrgAI's merge.

## Renderer

- Permissions UI (#14; `docs/design/permissions.md`, walk `docs/design/ux-review-permissions.md`): PermissionCard
  glance block `perm-location[data-kind]` (fails closed to "Working folder unclear"), effect sentence, rule chips with
  `data-broad`, a no-rule line, `perm-settings-link` (window event `orgai:project-settings-section`); a request with `referenceFolder` reads `perm-location[data-kind=reference]` "Touches a reference folder (read only): <folder>" plus `perm-reference-effect`, offers only Allow once and Deny and never synthesizes rules (`referenceLocation` / `REFERENCE_EFFECT` in `lib/permissionCopy.ts`; e2e/engagement.mjs drives it with `[mock:reference-shell]` and `[mock:reference-edit]`), and the reference folder hint (`REFERENCE_FOLDERS_HINT`) says OrgAI refuses edits and asks before any command naming the folder, with no "never" promise; Settings >
  Permissions Allowed folders `allowed-folder-*` (inside the `permissions-summary` disclosure) (quiet notice for folders main dropped on save); rules panel grammar
  check and kind chips. Helpers `lib/permissionCopy.ts` (`referenceEffect(toolName)`: command wording for Bash / PowerShell, "This call reads..." for Read / Glob / Grep; `permissionOffer` is the pure guard that hides scope buttons, chips and the settings link under a `referenceFolder`), `lib/decisionTitle.ts`; `Button` takes `inert` (aria-disabled, focusable, swallows clicks, styled in controls.css) and `ariaDescribedBy`; e2e `e2e/permissions.mjs` (e2e:free).
