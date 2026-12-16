# Claude Agent SDK facts

What was verified against SDK v0.3.312 by smoke scripts: task events, hooks, permission modes, worktree isolation, MCP servers added mid-session. Moved out of CLAUDE.md on 2026-11-07; see CLAUDE.md for the index.

- Claude Agent SDK facts verified against v0.3.312 (see `scripts/smoke-*.mjs`):
  - `task_started` (system message) arrives before the `SubagentStart` hook and carries `task_id` (= `agent_id`),
    `tool_use_id` of the spawning Agent call, `subagent_type`, `description`, optional `parent_task_id`.
  - The `toolUseID` argument of `SubagentStart`/`SubagentStop` hooks is a hook invocation id, not the Agent tool_use id.
  - Subagent assistant/user messages carry `agent_id` and `parent_tool_use_id`.
  - Subagents run in the background by default; the orchestrator's turn may end (`result`) and auto-resume when a report lands.
  - `CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS=1` removes Explore/Plan/general-purpose so only org-chart roles exist.
  - Plan usage (`scripts/smoke-usage.mjs`, Max login): `q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })`
    answers right after init. `rate_limits.five_hour` / `.seven_day` are `{ utilization: 0-100, resets_at: ISO string }`;
    `seven_day_opus` / `seven_day_sonnet` were null and the per-model weekly window came as
    `rate_limits.model_scoped: [{ display_name: 'Fable', utilization, resets_at }]`. A `rate_limit_event` arrives on every
    normal request (status `allowed`); its `resetsAt` is epoch **seconds** and `utilization` a 0-1 **fraction**, and it
    carries an undocumented `unifiedWindows` map. Mapping lives in `src/main/runtime/usage.ts`. Probed again on
    2026-11-04 (`scripts/smoke-usage-probe.mjs`, token-free, same Max login): `five_hour` was null, `seven_day` and
    `model_scoped` (Fable) were present, new keys `seven_day_breakdown`, `weekly_scoped_shares`, `pace` (null) and
    `spend` appeared, and there was no `limits[]` in the control reply; `mergeUsage` therefore keeps a window only an
    event reported (e.g. five_hour from `unifiedWindows`) until its reset passes, instead of letting the next poll erase it.
    UsageMonitor observes every usage.status broadcast and merges the idle probe onto the newest Claude status the same
    way, so the row survives between runs until its reset (`usageMonitor.ts` `observe`, fed from index.ts `broadcast`;
    unit-tested only).
  - In-process MCP tools (`createSdkMcpServer` + `tool` with zod shapes) surface as `mcp__<server>__<tool>` in
    `PreToolUse`, `canUseTool` and `tools` lists. Under `acceptEdits` they still hit `canUseTool`, so the Claude
    adapter auto-allows `mcp__orgai__*`. A handler may block indefinitely; the model receives its returned text.
  - `PermissionMode` includes `'auto'` (a model classifier approves or denies each call and prompts through
    `canUseTool` only when it cannot decide) and `'dontAsk'` (deny anything not pre-approved). Bare `allowedTools`
    entries (e.g. `"WebSearch"`) approve the whole tool before `canUseTool` is consulted (warning
    `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED`). Verified in `scripts/smoke-network.mjs` on haiku with a Max login: a whole
    spawn + ListAgents + SendMessage exchange ran under `auto` with zero `canUseTool` calls.
  - `AgentInput.name` injected from `PreToolUse` (`updatedInput`) makes a spawned agent addressable: `ListAgents` lists
    it as `worker-1 [ref] · worker · running`. The SendMessage input seen by hooks is
    `{ to, message, summary, type: 'message', recipient, recipient_kind: 'name' | 'main', content }`. A subagent
    cannot address the root by its role name: the main conversation's address is `"main"` ("No agent named
    'orchestrator' is reachable"). Messages to a report are queued for its next tool round; if it already finished it
    is resumed with the message. `network.ts` maps `main`/`orchestrator` to the root for the canvas.
  - Images (`scripts/smoke-images.mjs`, haiku, Max login): a streaming-input session that starts with a text prompt
    accepts a later user message whose `content` is `[{ type: 'image', source: { type: 'base64', media_type:
    'image/png', data } }, { type: 'text', text }]`, exactly what `claude.ts` `send()` pushes via `userContent()`.
    A 16x16 solid red PNG sent mid-session was answered "Red". Each turn emits its own `init` and `result`.
  - A SendMessage to a finished subagent resumes it, and the SDK emits `task_started` with `task_id` = that agent and
    `parent_task_id` = the messaging agent. A `task_started` for a known agent is therefore a resume, never a re-parent
    (`agentTree.resolveParent`). Observed in a persisted run record on 0.3.312; not yet reproduced by a smoke script.
  - Continuing a run resumes the chain's newest run; RunManager refuses while another live run holds the session.
    Unverified: whether a resumed session reports the same session_id (`forkSession: true` gives a new one); the chain
    therefore follows resumedFrom links and sessionId both (`runManager.sessionChain`). Verified by unit tests only.
- Worktree isolation (verified with `scripts/smoke-worktree.mjs`): `isolation: "worktree"` on an Agent call can be
  injected from `PreToolUse` via `updatedInput`. The CLI creates `<repo>/.claude/worktrees/agent-<id>` on branch
  `worktree-agent-<id>` from HEAD, confines Edit/Write to it, and leaves it behind uncommitted when the subagent
  stops. Registering `WorktreeCreate`/`WorktreeRemove` hooks makes the host responsible for creating/removing the
  worktree (the hook must return `worktreePath`), so do not register them just to observe. Commit and merge are
  the harness's job: `src/main/runtime/worktrees.ts`.
- MCP servers added mid-session (`scripts/smoke-mcp-midrun.mjs`, run once on 2026-11-02, haiku, Max login, about
  $0.014; results in its header):
  - In a main-thread `AgentDefinition.tools` whitelist, `mcp__<server>` and `mcp__<server>__*` admit that server's
    tools; `mcp__*` admits nothing (init tools []), and a subagent whose list is only `mcp__*` is refused at spawn
    ("would be spawned with zero tools ... unrecognized [mcp__*]").
  - `Query.setMcpServers` mid-session returns `{ added: [name], removed: [], errors: {} }`; `mcpServerStatus` right
    after shows the server 'pending' with no tools, and the next turn's init shows it 'connected'.
  - Whitelists are exact and fixed per query: with a whitelist that does not name the new server its tools never
    appear in init `tools`, the model is never offered them, and neither PreToolUse nor canUseTool fires. With `tools`
    omitted the new tool appears; the model reached it through ToolSearch, PreToolUse fired (agent_type main), then
    canUseTool (options carry `agentID` and `mcpServer`) and the call ran.
  - A subagent spawned after the add, with `tools` omitted, can call the new server even when its definition says
    `mcpServers: ['alpha']`: `AgentDefinition.mcpServers` does not restrict a subagent to the named servers.
  - Delegation gate facts (`scripts/smoke-delegation-gate.mjs`, SDK 0.3.318, haiku, 2026-11-08, variants A-D):
    `SubagentStop` returning `{ decision: 'block', reason }` keeps the subagent running, it acts on the reason, and its
    next stop has `stop_hook_active: true`. `PostToolUse` `hookSpecificOutput.additionalContext` on an `Agent` call
    reaches the calling model, for the root and for a subagent's own `Agent` call; `updatedToolOutput` did not reach the
    model. `PreToolUse` `updatedInput` with `run_in_background: false` makes `Agent` synchronous, in the order child
    `SubagentStop` -> `task_updated` -> `task_notification` -> parent `PostToolUse` -> `tool_result`; without it the call
    returns `async_launched` at once. Main-thread hooks carry `agent_type` = the root agent's name when `agent` is set, so
    use `agent_id` (absent on the main thread) to tell a subagent.
  - `SubagentHandback` (SDK 0.3.318, haiku, 2026-11-10; `scripts/smoke-delegation.mjs handback`, one run, plus the lab
    run `phase1-20261110T073250Z/03-ledger-orgai-claude-required-p1-r1` events): in permission mode `auto` a subagent
    reports by calling the built-in tool `SubagentHandback({ message })`; in `default` mode it is not offered and
    subagents end with plain text (`smoke-delegation-gate.mjs A`, same day). The call delivers the report to the caller
    when it runs and ends the subagent's turn. Hook order: `PreToolUse` (with the subagent's `agent_id`) -> `PostToolUse`
    (`tool_response` `{ success: true, message: 'Report delivered to your caller.' }`) -> `SubagentStop` with no
    `last_assistant_message` -> `task_notification` (`handback: 'send'`, `handback_report: { text }`, and a `summary`
    that is a harness note, not the report). The parent's `Agent` result says the report "was delivered to you as a
    message" and carries `handback`. A `PreToolUse` deny of the call reaches the subagent as a tool error; it acted on
    the reason (spawned the worker) and handed back again successfully. A `SubagentStop` block after a successful
    handback is ignored: the subagent did not continue and the parent acted on the first report. A subagent that ends
    with plain text in auto mode gets repeated `SubagentStop`s (`stop_hook_active: true`, the CLI asks it to hand back);
    if it never does, its `Agent` result has `handback: 'withheld'` and says no report was delivered. OrgAI therefore
    takes a report from the subagent's successful `SubagentHandback` (`PostToolUse`), gates required reports at its
    `PreToolUse` (provisional), and never blocks at `SubagentStop` once a report was handed back.
    Unverified (read from the bundled CLI, not run): the root's call (no handback contract) answers `success: false`
    ("not active for this agent"); a second handback to the same caller answers `success: false` ("already
    delivered"); whether a resumed agent may hand back again; `CLAUDE_CODE_DISABLE_SUBAGENT_HANDBACK` turns the tool off.
  - Not checked: `reloadSkills()`, `Options.skills` blocking, resume honouring new `agents`, and whether a resumed
    session keeps its session id or `total_cost_usd`.

## Verified against v0.3.318 by `scripts/smoke-staffing.mjs` (2026-11-09)

Haiku root, sonnet only where a check needs a second model or effort support; Max login. Model ids: `sonnet` resolves
to `claude-sonnet-5-5`, `haiku` to `claude-haiku-5-5` (`supportedModels()` is token-free). Hook input carries
`effort.level` on every tool call, and the default level was `medium` for the root and for subagents.

- Model through the hook, FULL id: NOT accepted. A `PreToolUse` `updatedInput.model = 'claude-sonnet-5-5'` on an
  `Agent` call is rejected by schema validation: the call returns an error tool_result "PreToolUse hook for Agent
  returned updatedInput that failed schema validation" with the allowed values `sonnet | opus | haiku | fable`, no
  subagent starts, and the model retries (same failure again). Only the four aliases pass through `updatedInput`.
- Model through the hook, alias: works. `updatedInput.model = 'sonnet'` over a definition that says `haiku`: the
  child's assistant messages carry `claude-sonnet-5-5` and `modelUsage` lists both models.
- Effort through the hook: works. Definition `effort: 'high'` (sonnet), hook sets `updatedInput.effort = 'low'`: the
  `PreToolUse` input for the child's own Bash call reports `effort.level = "low"`.
- Model and effort set by the model: works. Told to pass `model "sonnet"` and `effort "low"`, the root's Agent
  `tool_input` carried both; the child ran on `claude-sonnet-5-5` and its Bash hook input reported `low` (definition
  said `high` and haiku).
- Subagent effort from its definition (no override, definition `low`, sonnet): the child's Bash hook input reports
  `low` (the root's own level was `medium`).
- Root effort from its definition: NOT verified as working. `Options.agent = 'lead'` with a definition
  `effort: 'low'` (sonnet): the root's own Bash `PreToolUse` input reported `effort.level = "medium"`, not `low`. So
  an `AgentDefinition.effort` applies to a spawned subagent but, in this run, not to the main-thread agent chosen by
  `Options.agent`. `Options.effort` does set the root's effort (check 8): with `Options.effort: 'low'`, `model:
  'sonnet'` and no `Options.agent`, the root's Bash `PreToolUse` input reported `effort.level = "low"`; with
  `Options.agent: 'lead'` (sonnet, no `effort` field) plus `Options.effort: 'low'`, the root's own Bash call also
  reported `"low"`. So OrgAI sets the root's effort through `Options.effort`, not the root's definition.
- Effort inheritance (check 8b): with `Options.effort: 'low'` and a `worker` definition with NO `effort` field
  (sonnet), the worker's own Bash `PreToolUse` input reported `effort.level = "low"`: a report without an effort of
  its own inherits the session's `Options.effort` (it did not fall back to the default `medium`). One run, sonnet.
- Definition effort on a model without effort levels (check 9, 2026-11-10, one run): `supportedModels()` lists
  `claude-haiku-4-5-20251001` with no `supportsEffort` / `supportedEffortLevels` (every other row lists levels). A
  haiku root spawning a `worker` defined with `model: 'claude-haiku-4-5-20251001'`, `effort: 'medium'`: the subagent
  started, its assistant messages carry `claude-haiku-4-5-20251001`, its Bash ran, and its `PreToolUse` input had no
  `effort` (`effort.level` null). So an explicit effort on such a model is accepted and silently dropped, no error.
- Tier variable on a subscription login (check 10, 2026-11-10, two runs: the first put (a) and (b) in one session and the
  SDK stream carried no child assistant messages, so the child model could not be attributed; the second used one session
  per spawn and read the child model from `modelUsage`): haiku root, Max login, no `ANTHROPIC_BASE_URL`, `env` with
  `ANTHROPIC_DEFAULT_SONNET_MODEL=claude-haiku-4-5-20251001`. (a) a subagent definition without a model, hook
  `updatedInput.model = 'sonnet'`: spawned, `modelUsage` listed `claude-haiku-4-5-20251001` (the mapped id) and no
  sonnet. (b) a definition with `model: 'sonnet'`, no hook change: spawned, `modelUsage` again the mapped id, no
  sonnet. (c) control, same hook without the variable: `modelUsage` listed `claude-sonnet-5-5`. So the variable DOES
  redirect the `sonnet` alias on a subscription login, from the hook and from a definition. Caveat: the child model
  comes from `modelUsage` (root model plus the one extra id), not from child `message.model`, which this SDK stream
  did not emit for subagents in these sessions. A further run of the final script gave the same three results. Only
  `sonnet` on a Max login was tested: the other three variables and an API-key login are unverified. The control also
  shows the bare aliases today: `sonnet` is `claude-sonnet-5-5`, and `supportedModels()` resolves `fable` to
  `claude-fable-5-1`, not the default model `claude-fable-5-2`, so an alias is not always the newest model of its family.
- OrgAI behaviour since this (Claude adapter, `claude.ts` `sessionEffort` / `reportEffort`; unit tests in
  `claude.test.ts` with the fake `query`, live facts from checks 5, 8b and 9 above): the work session passes the root
  role's effort as `Options.effort` (every build, so restarts and resumes keep it; no key when the root has none).
  Only when it does, a report role without an effort gets `effort: 'medium'` (`CLAUDE_SDK_DEFAULT_EFFORT`) in its
  definition so it stays at the default instead of inheriting the root's; written for any model, since check 9 shows
  it is harmless where effort is unsupported. Roles with an effort keep theirs; values a model does not take go
  through unchanged, as before. `buildCompletionOptions` sets no effort. Not live-checked end to end in a run.
  Run staffing at spawn (spec 4.3; `claude.ts` `staffSpawn`, unit tests "run staffing at spawn" in `claude.test.ts`
  with the fake `query`, live facts from checks 1 to 4 and 10): each `ClaudeSession` holds one `StaffingBook`. For a
  native spawn that passed every denial the hook calls `decide` under the Agent call's `tool_use_id` (the parent is the
  hook's `agent_id`; a tier from an alias or tier name on the call and a valid effort are the `onCall` request; the plan
  guard is its `planGuard` input). The call's final `model` is `CLAUDE_TIER_ALIAS[tier]`, and only when the
  connection resolves that alias (`aliasTarget`: its `ANTHROPIC_DEFAULT_<ALIAS>_MODEL` variable; on a proxy only a
  tier its map names, since the variables come only from that map and the CLI would otherwise send its own native id;
  on the Anthropic connection always, natively), in these cases: the plan guard steered the spawn, or an automatic
  role is moved off the tier its definition runs on, or an automatic (or steered) `inherit` role has a known tier the
  resolver did not reach through its `unmapped` fallback. A report the root spawns on the root's own live tier gets no
  key: for a spawn by the root `inherit` is the main model under either reading, so it keeps the root's exact model (a
  pinned id such as `claude-opus-4-1` included). Otherwise no key. A role's tier is read one way in the resolver and the adapter
  (`staffing.ts` `roleModelTier`): the definition sends `role.model`, so an alias or tier name in it decides before
  `role.tier`. The root's tier is read live (`switchModel` changes it). An automatic role always gets an explicit
  effort, the resolved one or `medium` (`CLAUDE_SDK_DEFAULT_EFFORT`, never above its ceiling), written unless the
  definition already carries it (since 2026-11-10 an automatic report's definition carries `definitionEffort`, the effort
  the resolver picks when nothing is asked, so only a pick, profile default or retry writes one), so neither the CLI's per-model default nor a project `effortLevel` decides; a fixed
  role keeps its definition's effort. The row records what was sent: for a written alias the model it resolves to on
  the connection (its `ANTHROPIC_DEFAULT_<ALIAS>_MODEL` variable, else on a proxy the mapped id, else on the Anthropic
  connection the alias itself: since 2026-11-10 a concrete id in the Anthropic tier map that the session carries no
  variable for is not recorded, because the alias then resolves natively); with nothing written the definition's model (an `inherit` report of the root: the
  root's live model; a nested one: `inherit`). Whatever
  else the model wrote in `model` or `effort` is
  removed; a full id is never passed (it used to pass and fail the spawn), and the plan guard now writes `sonnet`
  instead of the everyday model id. When the spawn runs on other values than were asked (a clamp or the plan guard),
  the caller gets one line, "[OrgAI harness] <Role> was spawned on <label>.", through `PostToolUse`
  `additionalContext` on that Agent call (beside the receipt when there is one); that path is verified for foreground
  spawns (delegation gate facts above) and, since check 14 below, for a background spawn's `async_launched` result. The row is
  recorded at `task_started` (`recordStaffing`), an Agent `tool_result` with `is_error` before the agent started
  cancels the decision, and `SubagentStop` or a finishing `task_notification` calls `ended`. `Project.staffing:
  'fixed'` works like a fixed role in an automatic project: the alias and effort on the call are dropped, the report
  runs on its definition's model and effort, only the plan guard writes `sonnet`, and the caller is told in one
  sentence when something it asked for was dropped. The plan guard judges an `inherit` report by the model `inherit`
  resolves to (the root's live tier, a concrete id by its family), also when its parent is unknown to the book. The
  book survives query restarts; a resume in a new process starts with an empty book, so an `inherit` child of a report
  spawned before the resume runs as configured (the root's model, steered by the plan guard), and a step attempted
  before it counts as never attempted. A report resumed by `SendMessage` stays ended in the book. Not live-checked end
  to end in a run. A nested `inherit` follows the spawning subagent (check 11 below); OrgAI still writes the resolved
  tier's alias on every automatic nested `inherit` spawn the connection can resolve, and on a proxy whose map lacks that
  tier nothing is written and the row keeps `inherit` with the parent's tier, which is what runs.
- Nested `inherit` (check 11, 2026-11-10; `scripts/smoke-staffing.mjs 11stub`, zero spend, and `11`, one live session,
  about $0.02): root `lead` on sonnet spawns `mid` (definition model `haiku`), which spawns `grand` (definition model
  `inherit`). Stub (a local Messages stub that tells the agents apart by their system prompts): the grandchild's
  requests went to `claude-haiku-5-5`, the parent's model, not the root's `claude-sonnet-5-5`. Live (Max login, SDK
  0.3.318, `forwardSubagentText`, messages attributed by `parent_tool_use_id`): root `claude-sonnet-5-5`, mid
  `claude-haiku-5-5`, grandchild `claude-haiku-5-5`. So `inherit` in a nested spawn means the spawning subagent's model.
  Only `inherit` from a definition was checked, not an Agent call that omits `model` under a definition without one.
- `SubagentStart` additional context (superseded: verified live by check 13 in the 2026-11-10 section below; the
  matching question remains open): SDK 0.3.318 `sdk.d.ts` declares
  `SubagentStartHookSpecificOutput { hookEventName: 'SubagentStart'; additionalContext?: string }`, and the hook input
  carries `agent_id` and `agent_type` but no Agent `tool_use_id` (its `toolUseID` argument is a hook invocation id,
  above). It could carry the spawn's knowledge block without changing the Agent input (the spawn hook's `prompt`
  rewrite, which costs an auto mode classifier request), but where the context lands and how a start is matched to its
  Agent call are not established; nothing uses it yet.
- Parallel foreground spawns: works. Two Agent calls in ONE assistant message (same `message.id`), both forced to
  `run_in_background = false` by the hook, each child running `sleep 5` (about 7.5 s per child including model
  turns): SubagentStart at 1.3 s and 1.6 s, SubagentStop at 8.9 s and 9.2 s, so they overlapped almost completely.
  Sum of child durations 15.2 s, total wall 11.9 s (the rest is the root's two turns). The model put both calls in
  one message when told to in capital letters; without such an instruction that is not verified. The SDK emits one
  `assistant` message per content block, so count calls per `message.id`, not per message. Both receipts returned
  as separate `tool_result`s after their own `SubagentStop`.
- One-shot latency (haiku, same options as `buildCompletionOptions`: custom system prompt, `tools: []`,
  `maxTurns: 1`, `settingSources: []`, strict empty MCP; mirrored, the adapter was not imported; 5 sequential
  calls, ~60-word system prompt, one-word answer, all answered "solo"): total 2062 / 2502 / 3274 ms
  (min / median / max); median 1226 ms to the `init` message (process spawn and handshake) and 2019 ms to the first
  assistant message, so roughly half is process start and half model time. Above the 1.5 s median line in the
  design, so triage as a model call does not meet it on this machine.

## Background reports and hook context, verified by `scripts/smoke-staffing.mjs` 12-14 (2026-11-10)

SDK 0.3.318, Max login, haiku root (`Options.agent = 'lead'`) and haiku `worker`, permission mode `auto`, no
`allowedTools`, no `PreToolUse` rewrite (every hook logs and returns `{}` unless named), streaming input kept open until
the report came back, the CLI's debug log searched for `classifier_request_started` (the local classifier marker from
permissions.md). One run each, about $0.0026 / $0.0016 / $0.0013 (`total_cost_usd`; a local classifier request would
not be in it, and none was logged). Inputs to split-execution.md 3.2, 3.3 and 3.6.

- Background report hand-back (check 12): works, and the harness has the report text. The model itself wrote
  `run_in_background: true`. The `Agent` call returned at once (`tool_result` 1.3 s after the call, "Async agent
  launched successfully ... You will be notified automatically when it completes"; the root's only `Agent`
  `PostToolUse` fired then, `tool_response` `{ isAsync: true, status: 'async_launched', agentId, resolvedModel,
  outputFile, canReadOutputFile, canContinueAgent: false }`). `SubagentStart` fired just before that `PostToolUse`.
  The root then ran its own Bash (`echo`, 5.0 s) while the worker was in `sleep 12`, and ended its turn ("still
  running"): `result` at 6.5 s, its `Stop` hook carrying `background_tasks: [{ id, type: 'subagent', status:
  'running', agent_type }]`. At 20.0 s the worker called `SubagentHandback({ message })`: `PreToolUse` and
  `PostToolUse` (with `agent_id`, `tool_input.message` = the report) -> `SubagentStop` with NO
  `last_assistant_message` (its `background_tasks` still lists itself running) -> `task_updated` ->
  `task_notification` (`tool_use_id` = the Agent call, `handback: 'send'`, `handback_report: { text }` = the report,
  `summary` a harness note) -> the root resumed on its own: a new `init`, a new `prompt_id` on its hooks, and it
  quoted the report verbatim in a second `result`. No SDK `user` message and no hook on the root carried the report: it
  reaches the root model inside the CLI. So OrgAI reads a background report exactly as a foreground one (handback
  `PostToolUse`, else `handback_report`), and the receipt cannot come from the Agent `tool_result`. Classifier: zero
  `classifier_request_started`, zero `canUseTool` calls, no `PermissionRequest`; the `Agent` result's
  `tool_result_meta.permission_decision` was `{ decision: 'accept', source: 'config', reason_type: 'classifier' }`.
  Also seen: the worker's own `sleep` Bash became a background task of its own (`task_started` with
  `owned_by_subagent`, `parent_task_id`, then a `task_notification` whose `tool_use_id` is that Bash call, `summary`
  the Bash description, no `handback`), so a `task_notification` is matched to a report by its `tool_use_id`, not
  taken as the report's end. After the input closed the CLI emitted one more `init` + empty `result`.
- `SubagentStart` `additionalContext` (check 13): reaches the subagent. The hook returned `{ hookSpecificOutput: {
  hookEventName: 'SubagentStart', additionalContext: 'MARKER-13 violet-anchor-7' } }`; the worker, told to quote any
  `MARKER-` line in its context, handed back exactly that line. The text is not in the child's first SDK `user` message
  (that carried only the Agent prompt). It does not count as a spawn rewrite: the hook runs after the spawn's permission
  decision (debug `[Stall] tool_dispatch_start tool=Agent ... permissionDecisionMs=803` before `SubagentStart`), and
  there was no `classifier_request_started` and no "hook rewrote" line. Foreground spawn written by the model. Still
  open: matching a `SubagentStart` to its Agent call (the hook input has `agent_id`, not the `tool_use_id`;
  `task_started` came 1 ms before it with both `task_id` = `agent_id` and `tool_use_id`).
- `PostToolUse` `additionalContext` on a background `Agent` call (check 14): reaches the root. The root's `Agent`
  `PostToolUse` fired at launch with the `async_launched` response; returning `additionalContext: 'MARKER-14
  teal-kite-3'` (tool input untouched) made the root quote that line in the turn that followed the launch result, before
  its resume with the report ("done"). Zero `classifier_request_started`, zero `canUseTool`.
- Hook context size (2026-11-10, read from the SDK 0.3.318 CLI bundle, `strings` on the darwin-arm64 binary; not
  checked live): every hook's `additionalContext` goes through `bve` with threshold `kHe=1e4`. Up to 10,000 characters
  it is passed as is; above, it is written to a file and the model gets "Output too large ... Full output saved to:
  <path>" plus a 2,000-character preview. So a context pack sent as `SubagentStart` additional context stays within
  10,000 characters (`contextPack.ts` `CLAUDE_HOOK_CONTEXT_INLINE_MAX`).
- Interrupt and background tasks (2026-11-10, SDK 0.3.318 `sdk.d.ts` only, not checked live): the initialize field
  `perTaskStopAffordance` says that a consumer declaring it keeps running background agents on an interrupt; its
  absence "fails closed: the interrupt kills background tasks". OrgAI does not declare it. `Query.stopTask(taskId)`
  stops one task and is documented to emit a `task_notification` with status `stopped`. The Agent input's
  `run_in_background` is documented as "Agents run in the background by default".
- Not observed: whether the server-side judgment of a model-written `run_in_background: true` differs from a
  foreground one (only the absence of a local request is visible); the classifier's own usage; a background report
  that ends with plain text instead of `SubagentHandback`, or in permission mode `default` (no handback tool there).

## Read hook payload and denied reads, verified by `scripts/smoke-staffing.mjs` 15-16 (2026-11-10)

SDK 0.3.318, Max login, haiku root (`Options.agent = 'lead'`), permission mode `default`, each check in its own temp
project, one run each (about $0.0073 and $0.0015). `completeReadText` was imported from `contextPack.ts` through jiti
and run on every captured `tool_response`. Inputs to "Context pack on spawn" (core-runtime.md).

- Read `PostToolUse` payload (check 15): verified. `tool_response` is `{ type: 'text', file: { filePath, content,
  numLines, startLine, totalLines } }` (strings and numbers; `filePath` the absolute path as written). `content` is the
  raw file text, equal to the file on disk byte for byte (LF file, no BOM; CRLF and BOM were not tested), with no line
  number prefixes; the `cat -n` style numbers (`1\talpha`) appear only in the model-facing `tool_result`. `numLines`
  and `totalLines` count the empty line after a final newline (a five-line file with a trailing newline: 6). Whole read
  of the small file: `startLine` 1, `numLines` 6 = `totalLines` 6, accepted. The same file with `offset` 2, `limit` 2:
  `startLine` 2, `numLines` 2, `totalLines` 6, `content` `"beta\ngamma"`, rejected. A 3,000-line file (28,893
  characters) read without offset or limit was NOT paginated: `numLines` = `totalLines` = 3001, the whole text,
  accepted (there was no 2,000-line default here). `truncatedByTokenCap` was absent in all four responses; a read large
  enough to hit the token cap was not run (unverified: whether such a page has `numLines` < `totalLines` as well; the
  typings say the flag marks it). A subagent's Read carries `agent_id` and its `agent_type` in `PreToolUse` and
  `PostToolUse`; the root's carries no `agent_id` (`agent_type` = the root agent's name). Side observation: the
  model-facing tool results in this session carried extra text that the hook's `content` did not (the model said it
  asked to create a claude.ai document and ignored it); its source was not captured.
- Denied and failed reads (check 16): verified. With `.claude/settings.json` `{"permissions":{"deny":["Read(./secret.env)"]}}`
  and `settingSources: ['project']`, the Read of `secret.env` fired NO hook at all (no `PreToolUse`, `PostToolUse`,
  `PostToolUseFailure` or `PermissionDenied`); the model got `<tool_use_error>File is in a directory that is denied by
  your permission settings.</tool_use_error>` (`tool_result_meta.permission_decision` `{ decision: 'reject', source:
  'config', reason_type: 'rule' }`). A Read of a missing file fired `PreToolUse` then `PostToolUseFailure` (`error`
  "File does not exist. Note: your current working directory is ...", `is_interrupt` false, no `tool_response`) and
  no `PostToolUse`. So `completeReadText` never sees either, and a denied or failed Read cannot enter the store. The
  following allowed Read (`notes.md`) had the normal shape and was accepted.

## Compaction, verified 2026-11-10 (SDK 0.3.318, CLI 2.1.318)

`scripts/smoke-compaction.mjs` (haiku, `CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000`, API key through the lab endpoint; root
run about $0.12, subagent runs about $0.03 each), `Query.getContextUsage()` and `Query.supportedModels()` probes
(token-free), and the CLI bundle read with `strings` (marked).

- Thresholds: `getContextUsage().autoCompactThreshold` is 967,000 for claude-opus-5-5, claude-sonnet-5-5,
  claude-haiku-5-5 and claude-fable-5-1 (also as `fable`, `fable[1m]`, `claude-fable-5-1[1m]`, `sonnet[1m]`), 167,000 for
  claude-opus-4-5, claude-sonnet-4-5, claude-sonnet-4-6 and claude-fable-5-2. `claude-opus-4-1` reports claude-opus-5-5.
  Read from the bundle: threshold = window - min(max output, 20k) - 13k; `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (env twin of
  the documented `autoCompactWindow` setting, 100k to 1M) lowers the window; `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` is a
  test override. Idle compaction needs a 1h prompt cache and at least 200k tokens (bundle; not seen).
- Root compaction order (four compactions in one turn of the smoke): `PreCompact` (no agent_id, trigger 'auto') ->
  system `status` 'compacting' -> `SubagentStop` of a nameless fork (agent_type '', the summarizer; no task_started) ->
  `SessionStart` (source 'compact') -> `PostCompact` (compact_summary) -> `status` null with `compact_result: 'success'`
  -> `compact_boundary` (`compact_metadata.pre_tokens`, `post_tokens`). The turn goes on; no `result` in between.
- After it: a `SessionStart` hook's `additionalContext` reaches the model ("SessionStart hook additional context:
  MARKER-C1 ..." was quoted). The first user message is not kept verbatim: the model knew its secret word only from
  the summary's recap. Read from the bundle: up to 5 recently read files (5k tokens each, 50k in all) are re-attached,
  plus the status of each background agent and the SessionStart hook results; subagents get none of these.
- A subagent's compaction runs `PreCompact`, the summarizer's `SubagentStop`, `SessionStart` ('compact') and
  `PostCompact` with NO agent_id and the same transcript_path as the root, and emits no system message: a hook cannot
  tell it from the root's except that no `status` 'compacting' arrived on the stream.
- `supportedModels()` on this machine's subscription login and on an API key: `default` and `opus` -> claude-opus-5-5,
  `claude-fable-5-1[1m]` ("Fable"), `sonnet` -> claude-sonnet-5-5, `haiku` -> claude-haiku-5-5. With
  `ANTHROPIC_DEFAULT_OPUS_MODEL=claude-opus-4-5` and `..._SONNET_MODEL=claude-sonnet-4-5` it reports `default` and `opus`
  as claude-opus-4-5 ("Custom Opus model") and `sonnet` as claude-sonnet-4-5; a session with model `opus` then
  initialised on claude-opus-4-5 and sent every request there (lab relay).
- A subagent definition with model `sonnet` under root `opus`, no variables: requests went to claude-opus-5-5 and
  claude-sonnet-5-5 (lab relay, one run).
## Live permission mode change (typings only, 2026-11-10; NOT verified live)

Read from the installed typings, no smoke run (no tokens spent). Used by `setPermissionMode` in claude.ts / codex.ts.

- Claude Agent SDK 0.3.318, `sdk.d.ts` interface `Query`: `setPermissionMode(mode: PermissionMode): Promise<void>`, "Change the
  permission mode for the current session. Only available in streaming input mode." OrgAI always uses streaming input.
  `Options.allowDangerouslySkipPermissions` "Must be set to true when using permissionMode: 'bypassPermissions'" and is
  an `Options` field fixed when the query is built, so OrgAI never switches a query to bypass that was built without it.
  `AgentDefinition.permissionMode` exists; OrgAI sets none. `sdk-tools.d.ts` `AgentInput.mode` is "Deprecated; ignored.
  Subagents inherit the parent session's permission mode"; whether a nested report's "parent session" is the root or
  its spawning report (which may still hold an older mode) is not said, so OrgAI adds the parent report's modes.
  Unverified: how the CLI answers bypass on a query built without the flag, whether a Task
  report already running picks up a new mode, and whether a report spawned after `Query.setPermissionMode` inherits
  the new session mode or the query's build-time `Options.permissionMode`.
- Counting in claude.ts (`reportsUnchanged`, fake-query tests in `claude.test.ts` "ClaudeSession live permission
  mode"): a report counts unless every mode it may run under is no wider than the new one. Those modes are fixed when
  the PreToolUse hook approves the Agent call (keyed by tool_use_id, moved onto the report at task_started; an
  approved spawn not started yet counts on its own, an `is_error` tool result drops it, a query restart drops every
  unstarted one, and after `interrupt()` each one that existed then goes once its caller's turn is over: a root call at
  the next root `result`, a report's call at a root `result` once that report is done or failed, review L4; that
  `task_started` precedes the Agent call's result and the turn's `result` is from the smoke facts above, while what an
  interrupt does to running background reports is unverified) and when the agent is first
  seen: the query's build-time mode (always, because of the open question above), the mode last applied live, a
  change still in flight, a card's accept-edits grant, ctx.project's mode and the parent report's modes. Finished
  reports count too, because SendMessage resumes one; a resumed report that is wider than the live mode gets a run
  warning. So the count over-counts on purpose, for example every report of a run built in acceptEdits counts on any
  later narrowing below it.
- Grants around a change (claude.ts `allowWithScope`): a card answered while the live, pending or (before any switch)
  ctx.project mode is plan or dontAsk loses its setMode update (the rules stay) and does not call
  `ctx.acceptEditsGranted`. A setMode acceptEdits that reaches the CLI while `Query.setPermissionMode` awaits makes the
  adapter send the mode once more; the accept-edits flag clears only when no grant landed meanwhile. An MCP restart
  check stands down while a change is in flight and is scheduled again after it; if the query still changed under the
  await the change is refused. Codex and mock apply the same plan / dontAsk rule to `sessionAcceptEdits`.
- Codex app-server (@openai/codex 0.166.0, `codex app-server generate-ts`, stable and `--experimental`, token-free):
  `v2/TurnStartParams.ts` `approvalPolicy`, `approvalsReviewer`, `sandboxPolicy` (a `SandboxPolicy` object, not the
  mode string) hold "for this turn and subsequent turns". `v2/TurnSettingsUpdateParams.ts` (`turn/settings/update`) changes
  only reviewer, model, effort, summary and service tier of a running turn, and `thread/settings/update` appears only in the
  `--experimental` output. So a running turn keeps its sandbox and approval policy; the change reaches each thread at its
  next `turn/start`.
- `v2/SandboxPolicy.ts` (same generate-ts, re-read 2026-11-10): every `workspaceWrite` field is required
  (`writableRoots`, `networkAccess`, `excludeTmpdirEnvVar`, `excludeSlashTmp`), so an override cannot leave one to the
  user's config. What OrgAI sends (`codexProtocol.ts` `sandboxPolicyFor`): `writableRoots` = the roots the app-server
  was launched with (`sandbox_workspace_write.writable_roots` in the launch config) that `codexWritableRoots(ctx)`
  still returns now, so neither a later allowed folder nor a removed one widens it; `networkAccess: false` always, which
  narrows a user's own `network_access = true` (the only field that only narrows); the two temp switches come from
  `config/read` (stable method, `ConfigReadResponse.config.sandbox_workspace_write`, snake_case, read right after each
  app-server's initialize and before any thread starts, `cwd` = the project, so a config.toml edited later does not
  count): only an explicit null section means Codex's defaults (temp folders writable); a missing key (a Codex version
  that renamed or moved it), a failed read or a non-boolean value excludes the folder (narrower than any user setting).
  Whether `config/read` reports the values the running threads were started with, and how Codex applies the object,
  is unverified live.
- Counting in codex.ts (fake app-server tests in `codex.test.ts` "live permission mode"): `policyPending` holds what
  Codex holds for a thread; a turn/start answered after another switch keeps the entry on the policy it sent so the
  next turn/start corrects it, and the thread counts under both modes meanwhile. A thread inside a turn or with a
  turn/start in flight counts whatever its agent state; a thread with no resolvable role is counted. A turn/start
  that carried an override and was rejected or timed out on OrgAI's side (30 s, `codexAppServer.ts`; Codex may still
  have applied it) marks the thread `unknown` in `policyPending`: it counts under the sent mode and every earlier one,
  between turns too, and its next turn/start sends all three policy fields (`fullPolicyOverride`) until one succeeds
  (review M1). Whether Codex applies a turn/start whose answer OrgAI timed out on is unverified live.
- `setPermissionMode` refusals written by OrgAI as fixed text throw `PermissionModeRefusal` (`runtime/permissionModeRefusal.ts`, `userSafe`), which RunManager may show verbatim; anything derived from an SDK / CLI error stays a plain `Error` (Claude: "could not change its permission mode now", raw text only in the redacted run log). Fake-query / fake-app-server / mock unit tests; live unverified.
- Accept-edits grants: each adapter calls `RuntimeContext.acceptEditsGranted()` once per applied session / project
  grant of a setMode acceptEdits (Claude where `updatedPermissions` carries it, Codex / mock where they set
  `sessionAcceptEdits`), never on allow-once, and drops its own grant when a live change goes to default, plan or
  dontAsk (Claude: the CLI's single session mode is replaced). Unit tests in all three adapters; live unverified.

## SDK 0.3.319 (typings and fake-query tests, 2026-11-12; NOT verified live)

Dependabot PR #53 moved the SDK from 0.3.318 to 0.3.319. Read from the installed `sdk.d.ts` and the release notes; no
smoke run, no tokens spent.

- New task type `mcp_task`: a backgrounded MCP tool call, which per the release notes appears only with
  `CLAUDE_AUTO_BACKGROUND_TASKS=1` plus streaming input (OrgAI sets neither the variable nor anything that implies it).
  `task_type` stays a plain `string` in the typings. claude.ts treats every `task_type` other than `local_agent` (or a
  missing one) as a non-subagent task: never on the chart, counted in `backgroundTasks` (unless `ambient` or
  `skip_transcript`) so an MCP restart waits for its `task_notification`. Checked by the fake-query test "SDK 0.3.319
  mcp_task (and any unknown task type)" in `claude.test.ts`. `task_notification` may now carry `resourceLinks` for an
  `mcp_task`; OrgAI does not read them.
- `session_writes_lost` (`SDKSessionWritesLostMessage`) is now sent only when the CLI exits 0, after the last result;
  "Safe to ignore". Nothing in `src/` reads it (grep), so the change does not affect OrgAI.
- Live behaviour of both is unverified.

## A message for the root while a shell command runs (typings and fake-query tests, 2026-11-18; NOT verified live)

Problem: the CLI reads queued streaming input only at the root's next tool round, so a foreground Bash / PowerShell call
held a user message, a peer run's message and harness notices until the command returned or hit its timeout. Read
from the installed SDK 0.3.322 `sdk.d.ts`; no smoke run, no tokens spent.

- `Query.backgroundTasks(toolUseId?)` (and `SDKControlBackgroundTasksRequest`): with an id it backgrounds the single
  foreground task started by that tool_use block; the blocking call returns at once with a "running in the background"
  tool_result and the turn goes on; the task emits `task_notification` when it settles. Returns false only when the id
  matched no foreground task; throws when background tasks are disabled (`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS`).
  Without an id it backgrounds every foreground task, subagents included, so OrgAI never calls it without one.
- `task_started.is_backgrounded` (set for `local_agent` and `local_bash`): false for a task registered in the foreground
  with its tool call blocking; a later move arrives as `task_updated` `patch.is_backgrounded`. Whether every foreground
  Bash call is registered as a task at once, or only after a delay, is not documented.
- `SDKUserMessage.priority` ('now' | 'next' | 'later') has no doc comment; not used. The `tool_use_result` doc says only
  WebFetch / WebSearch calls "step aside" for a user's message today, so shell calls do not.
- claude.ts: `pushInput` (user send, `receive`, every `notifyOrchestrator` notice) calls `backgroundRootShells`, which
  asks `backgroundTasks(id)` for each root foreground shell call in flight (tracked from the root's own assistant
  tool_use blocks, no `parent_tool_use_id` / `agent_id`, not `run_in_background`; removed at its tool_result; cleared at
  the root result). Fire and forget: a rejection or a synchronous throw is logged (warn) and that call is not asked
  again; false while the call still runs is logged (warn) and asked again at its `task_started`; false after it ended
  is a no-op. The moved command is a non-subagent task, so it stays in `backgroundTasks` (MCP restart and exec
  settlement wait) until its notification. An interrupt `stopTask`s the commands the harness moved (they would have
  died in the foreground); commands the agent backgrounded itself are left as before.
- Not done: a SendMessage to a running report whose own shell is in flight. The typings say "the single task started by
  that tool_use block" without saying a subagent's call is a target or that the subagent then reads its queued message.
- Checked by `src/main/runtime/claudeShellBackground.test.ts` (fake query). Live: whether the CLI actually returns the
  placeholder and reads the queued message right after, and whether a just-started command is a registered task yet,
  are unverified.

## Auto mode denial signals (typings only, SDK 0.3.331, 2026-12-03; NOT verified live)

- `SDKPermissionDeniedMessage` (`type 'system'`, `subtype 'permission_denied'`): emitted when a call is auto-denied
  without a prompt (classifier, dontAsk, headless-agent auto-deny, deny rule); fields `tool_name`, `tool_use_id`,
  `agent_id?` (subagent), `decision_reason_type?` ('classifier' | 'asyncAgent' | 'mode' | 'rule' ...),
  `decision_reason?` (may carry ANSI escapes), `message` (what the model got). Best-effort; `result.permission_denials`
  is the authoritative record. PreToolUse hook denies, deny-rule overrides of a hook allow and path-scoped file denials
  are not covered. No tool input.
- `PermissionDenied` hook: input `tool_name`, `tool_input`, `tool_use_id`, `reason`, `mcp_server?` plus `agent_id` from
  `BaseHookInput`, no reason type; output `retry?: boolean`. OrgAI does not register it.
- OrgAI uses the stream message plus its own PreToolUse sighting for the input (permissions.md "Auto mode denials").
  Checked by fake-query tests only.

## Move to 0.3.339 (Dependabot PR #78, 2026-12-11; typings, fake-SDK-event tests and one token-free probe)

Read: `sdk.d.ts` and `sdk-tools.d.ts` of 0.3.339 diffed against a temp install of 0.3.331 (the package ships no
changelog; the 0.3.332-0.3.339 items came from the release notes summary in the task brief). Bundled CLI 2.1.339. No
smoke run, no tokens spent.

- Unchecked auto mode (0.3.337). Where auto mode's safety check cannot run (`no_check_in_session`, e.g. a gateway that
  drops it, or `no_verdict`, an outage), the call is refused and the turn ends with a `'success'` result whose
  `is_error` is true, whose `result` is the final assistant text and whose `permission_denials` entries carry
  `auto_mode_unchecked`. Before the fix `apiErrorFrom` read that shape as a dropped connection (transient, retried up
  to 4 times, each a paid turn) and `authFailureFrom` could read a final text mentioning 401 / unauthorized as an auth
  failure. Now `uncheckedAutoModeResult` makes it an ordinary ok turn end (a warn log line, the text as the root's
  result, no recovery); the refused call's `permission_denied` message (decision_reason_type 'classifier', per the CLI's
  strings) still goes through the existing auto mode denial card. Checked by fake-event tests in
  `claudeApiError.test.ts`. Not done, needs the Reviewer: `askWhenAutoModeCannotCheck` (would send such calls to
  `canUseTool` marked `autoModeUnchecked`) and `CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR` are not set. Unverified
  live: the exact shape, and whether the streaming CLI exits (the SDK then throws with that text) after such a result.
  Review fix M1: `permission_denials` covers the whole turn, so a turn with an unchecked denial that then ended on a
  529, a 5xx or a dropped connection matched the shape too and ended ok (no retry, the error text as the answer, exec
  success). The exemption is now `uncheckedAutoModeOnly(msg, lastAssistantError)`: the unchecked shape with no
  `api_error_status` and no root assistant error this turn. `apiErrorFrom`, the `provider.retry` ok event and the warn
  log line all use it; otherwise the turn goes through provider recovery as before. Fake-event tests in
  `claudeApiError.test.ts` (529 status, `overloaded` assistant error, plain unchecked result); typings only, unverified live.
- MCP server delivery. `mcpServersDelivery` now defaults to `'initialize'` (stdin) instead of `'argv'`
  (`--mcp-config` on the command line). The session sets `'initialize'` explicitly (claude.test.ts checks the option).
  Needs Claude Code 2.1.326+, so an older CLI named by `ORGAI_CLAUDE_PATH` fails at startup. Verified token-free on the
  bundled 2.1.339 (a throwaway `CLAUDE_CONFIG_DIR`, API base URL on a closed loopback port, no user message sent): a
  stdio server's `${VAR}` in `env` and `args` is expanded from the CLI's environment under both `'argv'` and
  `'initialize'`, so the `ORGAI_MCP_<hex>` placeholders keep working. URL and header expansion were not probed.
- `aborted: true` assistant messages (0.3.339 adds a broken stream to the interrupt case): the text is shown once as
  written and one harness row ("This reply was cut off before it finished.") follows it; a retry's full answer arrives
  under a new message id and is shown after it. `replaces` (uuids a later message supersedes) is still not acted on.
  Checked by a fake-event test in `claudeApiError.test.ts`; live shape unverified.
- `Query.setPermissionMode` now resolves with `{ mode }`, the mode in effect, which may differ from the one asked for
  (`claude -p` names it; other hosts may answer with nothing). Review fix M2: `permissionModeAnswer` classifies the answer
  with `canNarrowPermissionMode` (runOverrides.ts) and the session tracks the mode in effect, not the one it asked for:
  `liveMode` (so `agentModes`, `modesInForce` and the card grant check) becomes the answered mode. A narrower mode is
  tracked and logged (warn) and the switch resolves as applied; a wider or not comparable one (e.g. `dontAsk` answered
  for `plan`) is tracked and refused with a `PermissionModeRefusal` ("The session kept <mode> ..."), so RunManager does
  not show the requested mode as applied; an unknown or missing answer keeps the requested mode with a warn line. The
  re-issue after an in-flight accept-edits grant checks its answer the same way (a wider answer keeps the grant flag set).
  Fake-query tests in `claude.test.ts` (same, narrower, wider, not comparable, unknown, missing, re-issue); typings
  only, unverified live.
- Open after the review (not fixed): (L1) a `no_check_in_session` turn ends ok, so the continuation driver can still
  nudge it up to `maxAutoContinues` times, each meeting the same refusal: the same exposure as before 0.3.337. (L2) The
  denial card for an unchecked call depends on the `permission_denied` message carrying
  `decision_reason_type === 'classifier'` (unverified), and its wording says the classifier blocked the call, not that
  the check could not run. (L3) `initializationResult().mcp_servers_applied` is never read, and a Claude Code older than
  2.1.326 named by `ORGAI_CLAUDE_PATH` fails at startup with the SDK's own text, not an OrgAI message. (L4) A provider
  handoff transcript carries both the aborted partial reply and the full one.
- No change needed (grep and fake-event tests): `task_notification.reason` `'unfinished_at_resume'` with `task_type`
  (an unknown task id is ignored; an open report ends as `Task stopped`), `duration_ms`, new `startup_failure_reason`
  values, `rewindFiles()` error text and the Agent tool's `tool_use_result` content are not read or switched on
  exhaustively; Read's PDF page images arriving through `tool_result` go through the existing bounded media normalizer;
  `ClaudeDesign` tool types were removed and were never used; `PreSkillShellCommand` hooks do not apply since sessions set
  `disableSkillShellExecution`; the new `Interrupt` hook is not registered.

## Interim stops of a report with work of its own (observed in a live run, 2026-12-12; NOT verified by a smoke script)

- Observed four times in one OrgAI run (SDK 0.3.339, Windows): a lead report in an isolation worktree, with reports of its
  own started in the background (or a background Bash), ended its turn; the orchestrator got a task notification saying
  the lead "stopped with background work of its own still running ... may resume on its own", and the lead was in fact
  resumed later (when a child finished, or when the orchestrator sent it a message) and kept working in its worktree. The
  full sentence, read from the bundled `claude.exe`: "This agent stopped with background work of its own still running. It
  may resume on its own when that work completes or reports, and the same task-id notifies again if it does; the result
  below may be interim." A second string nearby: messages that "arrived after this run's last step, too late for the
  result below. The agent is being resumed with them and will notify again." So a subagent's `completed` notification is
  not its end while it has live descendants or queued messages: the same task id can run and notify again.
- Which side removes what: the CLI creates the isolation worktree and locks it (`claude agent agent-<id> (pid <n>)`); in
  this run the removal that went wrong was OrgAI's own (`removeWorktree` after a merge: "could not be removed (the folder
  could not be deleted); OrgAI removes it once it is idle"), not the SDK's. Whether the CLI itself removes an isolation
  worktree that has no changes when its agent stops was not checked.
- From the typings (0.3.339, not seen live): `system` `background_tasks_changed` carries the full set of live background
  tasks (REPLACE semantics, entries with `task_id`, `run_id`, `task_type`, `parent_task_id`, `ambient`; reset to empty when
  the CLI process restarts; `ambient` covers every `skip_transcript` task); `run_id` is new per run of a task ("A resumed
  task keeps its task_id and gets a new one"); SubagentStop and Stop carry `background_tasks` (in-flight work of the whole
  session, so not per agent).
- Not known: whether SubagentStop fires for an interim stop (OrgAI handles both it and the notification), whether a resumed
  lead gets a `task_started` (OrgAI also takes its first hook as the sign), how soon after its work ends the CLI resumes it
  (OrgAI waits at most 30 s), and whether a SendMessage always resumes a stopped report. OrgAI's guard does not depend on
  these: it never merges or removes a report the adapter still sees busy, refuses tool calls from a copy that is gone or
  lost its `.git`, and removes a copy all or nothing (core-runtime.md "Leads that end a turn with work still running").
