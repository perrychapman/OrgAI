# Permissions

Prompt fatigue (#14): allowed folders, rule matching, suggestions, and the permission card UI. Moved out of CLAUDE.md on 2026-11-07; see CLAUDE.md for the index.

## Main

- Permissions (prompt fatigue, GitHub issue #14; ARCHITECTURE.md "Permissions and prompt fatigue"):
  - Ignored saved rules: `permissions:ignored` (`window.orgai.permissions.ignored`, `listIgnoredRules`) lists rules `listRules` drops as `IgnoredPermissionRule { rule, reason, hiddenChar?, cut? }` (max 200, rule cut at 1,000 chars, OrgAI's own reason); `permissions:remove` deletes one by exact text, hidden characters included. No renderer yet; unit-tested only.
  - Allowed folders: `Project.allowedDirectories` (max 20, 1,024 chars each) are extra folders agents may read and
    edit like the project. ProjectStore drops on save and at boot (`cleanAllowedDirectories`, silent, logged at
    debug): relative, roots, UNC/device, the data dir either way, and through `runtime/allowedDirectories.ts`
    `allowedDirectoryRisk` (permissionRules.ts `isSafeSavedDirectory`) the project or inside it, a folder containing
    it, home or above, and a folder INSIDE a home config / credential / autorun folder (`SAVED_HOME_CONFIG_DIRS`: .ssh,
    .aws, .claude, .codex, .config, AppData/Roaming, .local/bin, .cargo/bin, Documents/PowerShell, browser profiles
    ...). RunManager `resolveAllowedDirectories` repeats the rules at run start on real paths (both spellings of home
    and project) and warns per missing or dropped folder; repoClone's destination check uses the same rule. Claude:
    `Options.additionalDirectories`; Codex: `sandbox_workspace_write.writable_roots`; never on trust-restricted runs.
    projects:save returns the cleaned list.
  - Two folder rules (folder offer second re-review N4, 2026-12-10). What the USER enters by hand (Settings > Allowed
    folders or reference folders, `orgai permissions folders add`) is judged only by the rule above, exactly the rule
    from before folder offers (identical to `git show 19a1eb67:src/main/runtime/allowedDirectories.ts`): a saved
    `~/Documents`, `~/OneDrive`, `C:\Program Files\X`, `C:\tools` or `~/.oh-my-zsh/x` stays saved and in force, and
    reference folders are untouched (the first fix round had briefly dropped such folders at boot; that is undone).
    What a permission CARD offers, shows in addDirectories, grants for the session or saves for the project goes
    through the strict card rule (next bullets) BEFORE anything reaches the store: RunManager's `allowDirectories`
    (every adapter's "Always allow in this project", and folder offers) refuses a failing folder with the run log line
    "Not saved for this project: <folder> is not a folder agents may be given from a permission card." and saves
    nothing for it. Checked by `allowedDirectories.test.ts` "review N4" (the saved rule keeps those folders, the card
    rule refuses them) and `runManagerFolderOffer.test.ts` "N4" (a saved `~/Documents` and a reference folder survive
    `cleanAllowedDirectories` / `cleanReferenceDirectories` and `resolveAllowedDirectories`; `allowDirectories([~/Documents])`
    returns [] and never calls the save).
  - The card folder rule (permissionRules.ts `isOfferableDirectory`, lexical apart from reading PATH): everything the
    saved rule refuses, plus (each checked in `folderOffer.test.ts` "second re-review N1-N3 / N6" unless noted)
    - a control, line-break, zero-width, bidi or other hidden character (sanitize.ts `hiddenCharIn`); `permissionTargetOf`
      returns null for such a path, so it never reaches a card or a terminal confirm line (N6);
    - on win32 a segment ending in a dot or a space, or holding `~` followed by a digit (8.3 short name): another spelling
      of some folder (N1);
    - a folder inside OR containing a `HOME_CONFIG_DIRS` entry (the saved list plus AppData/Local/Programs, ~/bin,
      scoop, .volta, .nvm, .pyenv, .rbenv, .rustup, .dotnet/tools, .gem, OneDrive/Documents/(Windows)PowerShell), so
      `~/Documents`, `~/Library`, `~/AppData/Local`, `~/AppData` are never offered (review H1; `folderOffer.test.ts`
      "review H1 / M3");
    - system folders inside or containing (win32 `Windows`, `Program Files`, `Program Files (x86)`, `ProgramData` on any
      drive; POSIX `/usr`, `/bin`, `/sbin`, `/lib*`, `/etc`, `/boot`, `/dev`, `/proc`, `/sys`, `/snap`, `/opt/homebrew`,
      `/opt/local`, `/System`, `/Library`, `/Applications`, `/private/etc`) (review M3);
    - a folder AT or INSIDE a `Documents/PowerShell` or `Documents/WindowsPowerShell` at any depth (a regex; it does not
      match a folder that only contains one);
    - a direct child of home named `OneDrive` or `OneDrive - <org>` (case folded), and its `Documents` (N2); a deeper
      folder such as `...\OneDrive - Contoso\Documents\Clients\Acme` stays offerable;
    - at or above a real Documents folder, or at or inside its `PowerShell` / `WindowsPowerShell` (N2). The folders come
      from `RunManagerOptions.documentsDirs` (the constructor calls `setKnownDocumentsDirs`, read by every
      `isOfferableDirectory` call without `SuggestOptions.documentsDirs`; bootstrap passes a resolver that runs once, at
      the first card check, so boot spawns nothing, and a throw counts as no folders): the desktop passes Electron's
      `app.getPath('documents')`; the CLI host resolves it in `host/documentsFolder.ts` (`<home>/Documents`, plus on
      win32 the `User Shell Folders\Personal` value through `%SystemRoot%\System32\reg.exe query`, 2 s timeout, `%VARS%`
      expanded, unknown variable left out; on linux `XDG_DOCUMENTS_DIR` or `~/.config/user-dirs.dirs`; fails soft).
      Checked by `documentsFolder.test.ts` (test seams, no registry read) and the "N2: RunManagerOptions.documentsDirs"
      test in `runManagerFolderOffer.test.ts`; the real Electron value and the real registry read are unverified here;
    - inside or containing any `process.env.PATH` entry, read at each check (absolute entries only, quotes removed, roots
      ignored, case folded on win32): `C:\Python312`, `C:\tools`, `C:\msys64\usr\bin`, `/opt/x/bin` and their parents
      when on PATH (N3);
    - inside any dot-folder directly under home (`~/.oh-my-zsh`, `~/.gradle`, `~/.ipython`, `~/.m2`, `~/.git-templates`,
      `~/.vim`, `~/.emacs.d` ...), and so also home and above (N3).
  - The card folder test (`allowedDirectories.ts isGrantableDirectory`, file system): `isOfferableDirectory` on the
    typed folder, `isRealSpelling` (exists, and `realpathSync.native` spells it the same, case folded on win32 /
    darwin: no junction, symlink, 8.3 or trailing-dot spelling), `isOfferableDirectory` on the real path, and the N2
    backstop `holdsShellProfileFolder` (a direct child named `PowerShell`, `WindowsPowerShell` or `powershell`, any
    entry kind; at most three lstat calls; any error but ENOENT / ENOTDIR counts as present). False on any error and when
    `opts.platform` is not this process's platform. Used by RunManager for offers (`folderAccess.offerable` / grant),
    for every card's addDirectories (`cleanCardFolders` in requestPermission, after the offer is decided against the
    adapter's own folders; a suggestion left empty is dropped and `ruleLabels` rebuilt; no suggestion left means Allow
    once only), again in decide() for an ordinary card's shown folders (`failingCardFolders`: a folder swapped for a link,
    moved or deleted since the card narrows a session or project allow to `{ allow, once }`, run log "Could not allow
    <folder>: ... This call was allowed once; nothing was saved.", `permission.resolved` with `scope: 'once'` and no
    `savedToProject`), and in `allowDirectories` before the store; by Claude `allowWithScope` (`grantableSuggestions`,
    with the card's own SuggestOptions; no options means no folder), Codex `ask` and the mock, for session and project
    scope alike. A missing folder is never shown or granted (it cannot be checked). Checked by `allowedDirectories.test.ts`
    "isGrantableDirectory" (junction, backstop, documentsDirs, PATH, win32 trailing dot / 8.3),
    `runManagerFolderOffer.test.ts` "second re-review" (a junction to a protected folder, the protected folder itself and
    a missing folder are stripped from an ordinary edit card while setMode stays; win32 `Documents.\PowerShell` and
    `DOCUME~1\POWERS~1` cards; a folder swapped for a junction after the card narrows session and project allows to once
    with nothing saved; an unchanged folder keeps `savedToProject`), and the adapters' "folder offer review N1" tests in
    `claude.test.ts`, `codex.test.ts` and `mock.test.ts` (trailing dot and 8.3 on win32 only, junction to a folder
    holding `PowerShell` neither granted for the session nor saved; a plain real folder still granted).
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
  - Folder offers (2026-12-10; `PermissionRequest.folderOffer`, `FOLDER_OFFER_THRESHOLD` 3, `runtime/folderOffer.ts`):
    - Suggestions (permissionRules.ts `permissionTargetOf` / `folderSuggestionFor`): an outside Read / Glob / Grep now
      derives only `addDirectories [its folder]` when offerable, else nothing (allow once only); before, it derived a bare
      `Read` / `Glob` / `Grep` rule (every call of that tool anywhere). A Grep `path` whose last segment looks like a file
      name (`.ext`, 1-8 chars) offers its folder; a Glob without `path` uses the fixed leading part of an absolute pattern.
      A shell call whose leading `cd <dir>` (else the provider's effective cwd) is outside the free folders gets
      `addDirectories` beside its rules (or alone when no rule can be offered). Derived and provider folders pass the
      card folder rule (`isOfferableDirectory`, above), so with the test home `~/Documents`, `~/Library` and
      `~/AppData/Local` are never suggested (`folderOffer.test.ts` "folder suggestions", "review H1 / M3"); that pure
      check is lexical, and RunManager's `cleanCardFolders` then removes any folder that fails `isGrantableDirectory`
      on disk before the card is shown.
    - RunManager (`offerFolder` in requestPermission): counts each request whose target (`permissionTargetOf` with no
      cwd: absolute paths and a leading absolute `cd` only, since RunManager does not know an agent's own cwd) is outside
      the project, the allowed folders and this run's session folders, at most 500 targets. When one offerable ancestor
      (deepest first, the target's folder included) holds 3 or more, the request gets `folderOffer { folder, access,
      asked }` and its addDirectories suggestions are replaced by exactly that folder (other suggestions stay;
      `ruleLabels` rebuilt). No offer when the adapter sent no suggestions (the provider forbade a "don't ask again",
      review M2), or when any addDirectories folder the adapter sent is not inside the offered folder lexically and by
      real path (the adapter applies its own suggestions after the answer, so the card could otherwise save a folder it
      never showed; review H1). A folder is offerable only when `isGrantableDirectory` passes (it exists and the file
      system spells it exactly as typed, `isRealSpelling`, so a symlink, junction, 8.3 short name or trailing-dot
      spelling is never shown on a card, second review M1; the climb moves on to its parent). Never with
      `referenceFolder`, `autoModeDenial` or a `maxScope`, while `held` / `limitHold`, when the stored project lists 20
      folders, and only where start() bound `folderAccess`: work runs (team or single) of a stored project, code or
      engagement, with `saveProjectPermissions`, not exec (`overrides.execMode`), setup-like, Chat or trust-restricted.
      An adapter's `folderOffer` is always deleted first.
    - Answer (`settleFolderOffer` in decide, before the adapter's promise resolves): 'project' calls the run's
      `allowDirectories([folder])`, 'session' adds the folder to a run-only list that `ctx.allowedDirectories()` returns
      beside the project's folders (so every adapter's live free-folder checks, and Claude's `additionalDirectories` on a
      restarted query, include it). Both first re-check the folder: `isGrantableDirectory` with the project, both spellings
      of the data folder and the reference folders (the folder shown must be its own real spelling; the earlier
      `samePath(canonical, dir)` check compared every spelling of both sides and so passed any link, second review M1),
      then `resolveAllowedDirectories` must return exactly that folder (case-folded equal, again grantable): a
      link or junction swapped in after the card was shown, a missing or moved folder fails. On failure the allow becomes
      `{ allow, once }`, the run log says nothing was saved, `permission.resolved` carries `scope: 'once'` and no
      `savedToProject`, and the failure counts as a decline (second review L3). `allowDirectories` now skips a folder
      inside one already allowed, so the adapter's own narrower addDirectories (applied after) saves nothing more.
    - Fatigue: an offer card answered with anything but a session or project allow (Allow once, Deny), or a grant that
      fails at answer time, is a decline; after 2 declines that folder, folders inside it and folders containing it are
      not offered again in the run.
    - Live saves: a `projects:save` (desktop) or `orgai permissions folders add|remove` (terminal's own host, through the
      same projects:save) whose request added or removed allowed folders (`hostChange.ts folderEditOf`: request vs stored
      before, confirmed by the saved list) moves every live work run of the project at once, single-agent runs included:
      the run's list takes exactly that edit (`setLive(..., 'folders')`), a removal also ends session folders under it
      (typed and real spelling) and puts the folder (both spellings) on `RuntimeContext.revokedDirectories()`, a log line
      "You changed the allowed folders (added ...; removed ...)." plus " Agents in this run can use the added folders
      now." on an addition and, on a removal, " Agents now ask before reading or changing files in a removed folder;
      shell commands the provider allows on its own may still reach it until its session restarts.", and
      `run.liveChange` with `what` including 'folders'. Engagement projects behave the same (`foldersOn` is
      `!restricted && !virtual`). A card grant (`allowDirectories`) likewise moves only the folders it named onto the
      run, never other stored folders (review L4).
    - Revoked folders (second review M2): a folder leaves `revokedDirectories()` when a save adds it (or a folder
      containing it) back, or a session / project allow of a card whose addDirectories names it or a folder containing
      it (decide(), `ActiveRun.unrevokeFolders`). Adapters judge a path with `allowedDirectories.ts revokedFolderOf(path,
      revoked, keep)` (keep = project + `allowedDirectories()`, + `referenceDirectories()` for reads): a path is kept only
      when its REAL spelling is inside a keep folder (either spelling of it), and revoked when either its typed or real
      spelling is inside a revoked folder, so a junction inside the project pointing into a removed folder stays revoked
      (second re-review N5; `allowedDirectories.test.ts` "review N5", a real junction): Codex (`matchOpts` freeDirs, so free `cd`, rule matching and `editPathsFree`) and the mock filter their own
      session folders through `claudeLiveFolders.ts unrevokedDirs` at every check; Claude's PreToolUse returns 'ask'
      ("OrgAI: <folder> was removed from the allowed folders, so this needs your approval.") for Read / Glob / Grep /
      Edit / Write / MultiEdit / NotebookEdit under a revoked folder after every deny gate and before every allow path
      (not in bypassPermissions), and canUseTool raises a card instead of auto-allowing. What still remains until the
      provider session restarts: shell commands the Claude CLI allows on its own in a working folder it got at query
      start or from a card (inferred, not checked live), and the Codex sandbox's `writable_roots`, built at app-server
      start, so sandboxed shell writes and `apply_patch` there need no approval (from code); Codex has no read
      approvals at all. Whether the CLI honours a hook 'ask' inside its own working folders is UNVERIFIED live.
    - Mock `[mock:folder-offer]` (work runs, not quick): the root makes five calls in order, each awaiting its answer,
      under S = `<dirname(project)>/<basename(project)>-shared`: Read `S/notes.md`, Read `S/plan.md`, Grep
      `{ pattern: 'TODO', path: S }`, Edit `S/sub/todo.md`, Read `S/notes.md`, then says "Mock: the folder offer script is
      done.". A call asks only when its target is outside the project, the live allowed folders and the mock's session
      folders. Through RunManager: card 3 (Grep) carries `folderOffer { folder: S, access: 'read', asked: 3 }`; after a
      session or project allow of it calls 4 and 5 raise no card; with Allow once everywhere cards 3 and 4 carry the offer
      (card 4 `access: 'edit'`) and card 5 does not (two declines). Fake tool results; S must EXIST on disk for a grant to
      take effect (e2e creates it), otherwise the grant fails closed to once; since second review M1 it must also exist
      and be spelled as the file system spells it for card 3 to carry the offer at all (`e2e/lib.mjs` TMP is
      realpath'd, so e2e projects are). Since the second re-review S must also pass the card folder rule: not inside or
      containing a PATH entry of the app's environment and not inside a dot-folder directly under home (true for the
      e2e temp folders on the usual runners; not checked against CI's PATH). `[mock:fatigue]`'s `sibling-notes` folder
      is never created, so its edit card shows no folder (setMode only) and grants none.
    - Adapters for a folder that joins `allowedDirectories()` mid-run (Adapter Engineer, `claudeLiveFolders.ts`): Claude's
      PreToolUse hook (canUseTool as backstop) allows Read, Glob with a path and Grep with a path under such a folder in
      every mode, and edits only when every mode the agent may run under maps to acceptEdits or an allowed bypass; only
      folders not in the running query's `additionalDirectories` (those are the CLI's); real path, no link out, no
      protected segment or file, never a reference or data folder. `cd` was already free (`matchOptionsFor` is live).
      Codex: cds and accept-edits file approvals read the list live; `writable_roots` takes it at the next app-server
      start; Codex has no read approvals. Mock: all free-folder checks read the list live.
    - Checked by `folderOffer.test.ts` (targets, suggestions, count, fatigue, bound, `folderEditOf`, containing and
      system folders on win32 / darwin / linux, the second re-review N1-N3 / N6 rules), `allowedDirectories.test.ts`
      (the saved rule unchanged for typed-in folders, `isGrantableDirectory`, `revokedFolderOf` with a real junction),
      `documentsFolder.test.ts`, `runManagerFolderOffer.test.ts` (offer on card 3 and 4, adapter value dropped, project and
      session grants, gone folder narrowed to once, a junction never offered, a folder swapped for a junction refused at
      answer time, failed grants count as declines, declines, cap, reference / auto-mode / Chat / exec, engagement, live
      saves for code, engagement and single runs with the revoked list, the mock marker through the real MockAdapter;
      its temp folder is realpath'd because CI temp folders may be 8.3 or /var spellings), `claudeLiveFolders.test.ts`,
      the "live allowed folders" and "removed allowed folders" tests in `claude.test.ts`, two `codex.test.ts` tests and
      the folder-offer block in `mock.test.ts`. Junction tests use `symlinkSync(target, link, 'junction')` (no privilege
      on Windows; a symlink on POSIX). UNVERIFIED live: whether the Claude CLI asks canUseTool / honours a hook allow for a Read outside
      its working folders, a hook allow against settings deny rules, a CLI `cd` into a non-working folder after the hook
      allows it, Codex `apply_patch` outside `writable_roots` and sandboxed shell writes there before the next app-server
      start; whether the Claude CLI itself ever adds a working folder from a session update other than the
      addDirectories OrgAI returns. Electron's `app.getPath('documents')` and the CLI host's registry read were not run
      against a real redirected profile. No live provider was run.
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

- Auto mode denials (2026-12-03, redesigned 2026-12-05; `runtime/deniedCalls.ts`, Claude adapter `permissionDenied` /
  PreToolUse, mock `[mock:auto-denied]`): when Claude's auto mode classifier blocks a tool call, OrgAI asks the user
  itself instead of relying on the agent to call `request_permission_rules`, in one of two ways: a rules card with the
  narrowest safe standing rule, or, when no such rule exists (`git push`, `rm -rf x`, a pipe into a shell), the ordinary
  permission card for that exact call with only Allow once and Deny. The earlier exact `git push` rule, its repository
  facts read (`pushFacts.ts`, `PushFacts`, confirmed push targets, the PreToolUse re-read) and the mock's stub facts
  were removed after a fourth review round (a stored push target overwritten by a second card; `git push origin HEAD`
  defeating the branch pin).
  - Signal: the stream message `SDKPermissionDeniedMessage` (`type 'system'`, `subtype 'permission_denied'`; SDK
    0.3.331 `sdk.d.ts`), which carries `decision_reason_type`, `decision_reason`, `agent_id` and `tool_use_id` but no
    input. The input, agent and cwd come from the call's PreToolUse sighting (`deniedSightings`, newest 200, keyed by
    tool_use id), recorded only after every PreToolUse deny gate let the call through (spawns and harness tools are
    never recorded). A sighting keeps `sightingOf`'s fields (command, url, file_path, notebook_path, path, pattern,
    query; strings only, never Write / Edit contents), each at most 4096 chars (a longer one is cut and marks the
    sighting `oversize`), plus `onceCanonical`: the tool name and the FULL shell command (at most 4096, never cut), or for
    a non-OrgAI MCP tool its full input as sorted-key JSON (at most 4096); null for any other tool or a longer input.
    PostToolUse and PostToolUseFailure delete the sighting of a call that ran. The `PermissionDenied` hook is not used:
    it lacks the reason type, and blocking in it for a user answer would rely on hook timeouts nobody has verified. So
    the card is raised asynchronously; the denial reaches the model as usual and the answer follows. Checked from the
    typings only; that the CLI emits the message for classifier denials in OrgAI's setup (canUseTool present) is
    UNVERIFIED live, and the SDK calls the message best-effort (`result.permission_denials` is authoritative but has no
    reason type, so it is not used).
  - Decision (`decideDeniedCall`, pure, synchronous in the adapter so two denials of one call raise one card): only
    reason type `classifier`. Never `mode` (dontAsk), `rule` (a deny rule is the user's word), an unknown or missing
    type, or `asyncAgent` (it replaces the ask's own reason, which may have been a per-call safety check). Never on an
    exec run (`overrides.execMode`), a trust-restricted run, a run without `requestPermissionRules`, for `mcp__orgai__*`,
    spawn, agent-network or session-control tools, or a call a deny gate would refuse (`gateDenies`; Claude: self-control,
    build config, reference-folder edit, a shell command touching a reference folder, the MCP grant gate; the mock the
    same with the step's `input.cwd`). Then:
    - `card` (request_permission_rules): `chooseSuggestions` with no provider suggestions (per-segment shell prefixes,
      `mcp__<server>` for user-configured servers, exact tool rules for agent-installed ones, the bare name for other
      tools, never an edit rule). Every rule must be valid, not blanket, not too broad, not refused by
      `allowRuleRefusal` / `isUnsafeAllowRule`, never OrgAI's server: no exception, so `git push` never gets a rule. The
      set must cover the command under the matcher, else nothing (all or nothing). Example: `gh pr create --fill` gives
      `Bash(gh pr create:*)`.
    - `once` (ordinary permission card): a shell or non-OrgAI MCP call with no offerable rule, readable folder lists and
      a fingerprint (`fingerprintOf`: sha256 of `onceCanonical` and the hook's cwd by real path, `realFolder`). A missing
      or cut sighting gets the quiet row "OrgAI could not see the whole call, so it did not ask." Edit / Write / WebFetch
      and other tools never get one (the no-rule row).
  - The allow-once card: the adapter calls `RuntimeContext.requestPermission` (the same request canUseTool raises) with
    `toolName`, `input` (`onceCardInput`: `{ command }` for a shell tool, the full MCP input), `summary` (`describe`) and
    `autoModeDenial: { reason }`, no suggestions. `reason` (`onceReason`): "Auto mode blocked this call. <Agent> asked to
    run it; allowing lets it run once, exactly as shown. Auto mode's note (provider text, not OrgAI's): "<note>"", plain
    text, one line, at most 400 characters (the note is cut to fit, at most 200). RunManager (runtime-3's part) drops
    suggestions and labels, sets maxScope 'once' (restricted runs too), skips the allow counter and narrows any allow to
    once; the renderer and TUI (ui-1's part) show the reason and offer Allow once and Deny only. The adapter treats any
    allow as once regardless.
  - Allowance (`OnceAllowances`, per session, never carried to another): on Allow the adapter keeps { tool, fingerprint,
    expiry now + 5 min (`ONCE_ALLOWANCE_MS`) } under the hook's agent id, at most one per agent (a new one replaces it),
    and only when the run is not held, limited or ending at answer time (else the row "Allowed once, but the run was
    paused, so the allowance was not kept." and a harness text saying the call stays blocked). Cleared on stop,
    interrupt (hold, window-share cap), a usage limit and a model switch; a take on a paused or ending run clears it.
    PreToolUse consumes it only AFTER every deny gate (self-control, read_document / edit_document role checks, stopped
    report, build config, reference edit, MCP grants, lost tool, delegate, Skill, handback), after the quick edit grant,
    the reference shell guard's ask and the folder-list read, at the place the rule allow happens (right after it): the
    same hook agent, tool and fingerprint (identical command or MCP input, same real cwd), not expired, deleted before
    the hook allow ("OrgAI: allowed once by the user after auto mode blocked this exact call"). Any other call leaves it
    in place. A consumed, expired or cleared allowance never allows. The allowance is taken before the
    `.claude/settings.json` shell ask, which guards only the CLI's own allow matching. A shell call that sets
    `dangerouslyDisableSandbox: true` has no canonical form (`onceCanonical` null): no card, no allowance, the quiet row,
    and it never matches one; `run_in_background: true` is part of the canonical form and shown on the card input, so a
    background and a foreground call never match each other (`timeout` and `description` stay out). The card is raised
    only when the hook's agent id is the agent the card names (an agent the session does not know yet would name the
    root): else the quiet row. A successful `setPermissionMode` clears the allowances (mock too). Known, pre-existing:
    standing rule allows (`matchingRule`) also ignore `dangerouslyDisableSandbox`. The deny memory (`DeniedCallLedger`),
    the cap of 12 and the allowances live in the adapter session; every start or continuation builds a new
    `ClaudeSession` (`ClaudeAdapter.start`), so a continuation resets them (a query restart inside one session keeps
    them). The mock consumes the allowance in `autoDeniedCall` after only the rule check and the reference shell guard
    (a retry also passes the self-control gate); it runs no MCP gate on a retry, unlike the Claude PreToolUse.
  - Fatigue limits: one card per rule set (or per exact call) per run, one open card per agent (either kind), and
    `DENIED_CALL_CARD_CAP` 12 cards per run counting both kinds. A denied rule set or a denied exact call (dedupe key: the
    fingerprint, so tool + input + real cwd) is never asked again; an exact call allowed and consumed may be asked again
    (a fresh decision). Quiet harness rows on the agent instead of a card: no rule ("No rule could be offered for it, so
    OrgAI did not ask."), sighting missing or cut, already denied ("You denied <rules> earlier in this run" / "You denied
    this exact call earlier in this run, so OrgAI did not ask again."), already asked, a card open for this agent, the
    cap, held run. An agent's own `request_permission_rules` is refused at PreToolUse (`stateCovering`) only when its set
    equals a set an auto mode rule card asked about (open: wait; denied: do not retry; granted: retry) or is a subset of
    an open or granted set; never because it is a subset of a denied set. Rules are compared normalised
    (`normalizeRule`: `Bash(npm test *)` is `Bash(npm test:*)`, trimmed).
  - Held runs: while the session is held for the user (interrupt, window-share cap; the same test every harness notice
    uses), on a usage limit (the adapter's `limited`, RunManager's `limitHold`) or ending, no card is raised and no turn
    started; the quiet row says "The run is paused for you, so OrgAI did not ask; add a rule in the rules panel if the
    call is needed." An answer to a card raised before the hold goes through `holdNotice` (kept for the user's next
    message).
  - Rule card text: "Auto mode blocked this call. <agent> asked to run <tool> "<command, one line, at most 120 chars>"
    (the agent's command, quoted as written). Auto mode's note (provider text, not OrgAI's): "<reason>"". The agent's
    command, its name and the provider reason are untrusted: ANSI / OSC sequences, C0 / C1 controls, zero-width and bidi
    characters removed, one line, bounded (name 60, command 120, reason 200 chars), double quotes turned into single
    ones so the quote cannot be closed early. One info log line per raised card ("Asked the user about a call auto mode
    blocked for <agent>: <rules>" / "Asked the user to allow once a call auto mode blocked for <agent>: <summary>").
  - Answers: a rule grant is a run (or project) rule that RunManager puts in `allowedRules()` before the promise
    resolves, so the retried call is allowed by the PreToolUse rule allow, after every deny gate. The root gets a
    harness message (`notifyOrchestrator`; held runs keep it for the user's next message): "The user allowed <rules>
    (this run only | saved for this project). Retry the blocked call now.", for an allow-once card "Harness: auto mode
    blocked your call <summary>. ALLOWED ONCE: retry the blocked call now, unchanged (same command, same folder); it is
    allowed for one run within 5 minutes.", or the deny text "... Do not retry the call or work around the denial ...
    The user's note: "<note>"" (cleaned to one line, at most 300 chars, quotes made single; left out when empty). A
    report gets the same text as PreToolUse `additionalContext` on its next tool call (UNVERIFIED live that it reaches the
    subagent) plus a row, and its orchestrator a harness message.
  - Unicode whitespace (review M1, 2026-12-04): JavaScript's `trim()` / `\s` drop U+0085, U+00A0, U+1680,
    U+2000-U+200A, U+2028/2029, U+202F, U+205F, U+3000 and U+FEFF, a shell does not split on them, so
    `git push origin<U+00A0>` used to trim to `git push origin` while git got the remote word `origin<U+00A0>` (a local
    path). Now `ruleMatch.ts` `shellRulesFor` refuses a command holding any of them (like a hidden character) and ignores
    a rule holding one (`hasUnicodeSpace`), for every shell rule, exact or prefix, in every adapter; `ruleCoversButRefused`
    still reports such a command as covered-but-refused, so the Claude hook asks instead of leaving it to the CLI's own
    match. `deniedCallRules` offers nothing for such a command (an allow-once card can still be raised for it: the
    fingerprint is of the exact bytes). `sanitize.ts` is unchanged (its hidden-character set serves names, URLs and
    other fields where a no-break space is legitimate).
  - PostToolUseFailure (review L1, 2026-12-04): a call that ran and failed reaches `PostToolUseFailure` instead of
    `PostToolUse`; the adapter now registers that hook and it deletes the call's sighting too (nothing else). That the
    CLI never fires it for a permission denial comes from the typings (`duration_ms` "excludes permission-prompt time")
    and sdk-facts.md check 16 (a deny-rule denial fired no hook); for a classifier denial it is UNVERIFIED live (if it
    did fire first, the card for that call would be lost, never widened).
  - Checked by `deniedCalls.test.ts` (no rule a refusal check refuses is ever offered: `git push`, `git push origin dev`,
    `rm -rf x`, pipes into a shell and 16 more get [] and the `once` outcome; every offered rule passes allowRuleRefusal,
    isUnsafeAllowRule, too-broad and blanket; every exclusion of `once`: reason types, exec, trust-restricted, no
    requestPermissionRules, own tools, a deny gate, Edit / Write / WebFetch, unreadable folder lists, held, missing or
    cut sighting; dedupe open / denied / allowed-then-asked-again; the shared cap; the 400-char plain reason; canonical
    form, card input and fingerprint; `OnceAllowances` take-once, other agent / tool / input / folder, replace, expiry,
    clear; stateCovering; sanitising; answer texts), `claude.test.ts` "auto mode denials" (fake query: the push raises
    the ordinary card with autoModeDenial and no suggestions or rule card; allow then the identical retry hook-allowed
    exactly once, not `--force`, a trailing space, PowerShell or another folder; another agent, expired, after an
    interrupt and the next send, after stop, after a model switch: not allowed; an allow answered after a hold keeps
    nothing; deny remembered with the user's note passed on, an allowed and consumed call asked afresh, the same command
    in another folder asked; one open card per agent and the cap shared by both kinds; two denials of one call raise one
    card; a report's allowance usable by that report only, its answer on its next call; no allowance created for or
    consumed by `orgai runs stop R1` or a control-file read (a planted allowance stays unconsumed behind the gate); a
    command touching a reference folder asked, never allowed; the gh rule card and its standing grant; sightings keep
    the full command; canUseTool's self-control backstop uses the hook's cwd), `mock.test.ts` "[mock:auto-denied]",
    `ruleMatch.test.ts` "M1" (Unicode spaces never match a rule) and `claude.test.ts` "L1" (PostToolUseFailure drops the
    sighting). `e2e/permissions.mjs` checks the card ([data-testid="perm-auto-denied"] with the reason, the exact command,
    only Allow once and Deny, no escape codes), one retry through, deny remembered and the gh rules card; it needs
    RunManager's autoModeDenial handling (runtime-3) and the card's block (ui-1), so it passes only on the merged tree.
    The mock waits for the answer and retries itself, while the real adapter does not wait (the denial reaches the model
    at once) and depends on the model acting on the later harness message. UNVERIFIED live: whether and when the CLI
    sends `permission_denied` for a classifier denial, that a PreToolUse hook allow lets the identical retry past the
    classifier in auto mode for this flow (verified only in general, scripts/smoke-permission-hook.mjs), the model
    retrying unchanged after the harness message, hook additionalContext on a subagent's call; no smoke script was run
    (it would spend tokens). Open: the shell fingerprint covers the command string only, so a retry with other Bash
    fields (`timeout`, `run_in_background`, `description`, `dangerouslyDisableSandbox`) still matches.
  - Mock: `[mock:auto-denied]` (work runs, default script): the root's `git push origin dev` is blocked
    (`MOCK_AUTO_DENIED_MESSAGE`, provider reason with an ANSI colour code) and raises the allow-once card. Allow once:
    the root tries `git push origin dev --force` (blocked, `MOCK_AUTO_DENIED_FORCE_RESULT` never printed), the identical
    push (runs, `MOCK_AUTO_DENIED_RESULT`) and the identical push again (blocked: consumed); the next push step raises a
    fresh allow-once card. Deny: the answer row with the note; later identical pushes get the "You denied this exact
    call" row. Last, `gh pr create --fill` (`MOCK_AUTO_DENIED_GH_COMMAND`) gets the rules card `Bash(gh pr create:*)`
    (grant: the retry prints `MOCK_AUTO_DENIED_GH_RESULT`). A tool step's `autoDeniedRetry` lists the calls tried after
    an allow. Deviations: the mock waits for each answer and its retries never raise a card.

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
- Folder offer card (renderer; contract `PermissionRequest.folderOffer`, `FOLDER_OFFER_THRESHOLD`; spec `docs/design/permissions.md` "Folder offer"): `folderOfferOf(request)` in `shared/view/permissionCopy.ts` is the one guard (fails closed: ignored with `referenceFolder`, `autoModeDenial` or any `maxScope`, with a malformed or relative folder, or when no `addDirectories` suggestion names exactly that folder, compared by `pathKey`) and returns the folder as one visible line (hidden and bidi characters shown as `\uXXXX`, `shortFolder` cut from the middle); `folderOfferCopy` gives the words (always "read and change", "engagement" for an engagement-kind project, never read-only). PermissionCard shows `perm-folder-offer` (`perm-folder-path` with a `title`, `perm-folder-expand` to see the whole path, `perm-folder-effect`), keeps Allow once (`perm-allow-once`) as the primary, autofocused button (the brief asked for the folder action; the Reviewer blocked that: Enter must not be a lasting grant) and adds `perm-allow-folder` (scope project) and `perm-allow-folder-run` (session) beside it; the guard also fails closed unless every addDirectories directory of every suggestion is that one folder, and `extras` (a mode switch or rule beside it) keeps the effect sentence and the terminal question honest; the effect says "under the project's permission mode", never "without asking"; `perm-settings-link` reads "Allowed folders in settings" and opens `PROJECT_SETTINGS_SECTIONS.allowedFolders`. The offer is said once per request through the frame announcer (`useAnnounceOnce`). After a successful project answer the tray receipt (`decision-receipt[data-kind=folder]`) says the answer was given and links to Allowed folders (it cannot tell whether main saved or dropped the folder, and has no undo: removing it is a settings edit; a rule receipt from the same answer is not shown). Other suggestions beside the folder (a mode switch, a rule) keep their effect sentence on the card. The terminal UI (`cli/tui/decisions.ts`) uses the same helper: key `a` stays the two-step project answer, labelled "Allow this folder for the project", and its question names the folder. `NeedsInline` needed no change: a request outside the project is never answerable inline. Settings > Permissions > Allowed folders is the same component for code and engagement projects; it sits inside the closed "Rules and folders you allowed" disclosure, which the deep link opens, and nothing in it is disabled while a run is live (saving reaches the run through main, Runtime Lead's part). Checked by unit tests (`permissionCopy.test.ts` folder offer, `cli/tui/decisions.test.ts` folder offer card); typecheck clean; not walked in the running app (the `[mock:folder-offer]` e2e is the QA Engineer's after the merge). Not verified: card layout at both window sizes and both themes by eye.
