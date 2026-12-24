# Connections, Codex, LiteLLM and MCP

Tiers and model discovery, connections vs adapters, multi-provider, proxies, child env isolation, Anthropic status and auth failures, Codex, LiteLLM, MCP, MCP library and OAuth, connectors (catalog and gallery UI). Moved out of CLAUDE.md on 2026-11-07; see CLAUDE.md for the index.

## Main

### Enterprise gateway diagnostics and recovery (#76, #111, #112)

If your Databricks setup uses only an MLflow URL, open **Settings → AI providers** and select
the proxy. Choose **Set Claude route** to fill **Proxy base URL** with the same workspace's
`/ai-gateway/anthropic` route. OrgAI keeps your **OpenAI base URL**, including an implicit
`/ai-gateway/mlflow/v1`, and the existing **Models endpoint**. Review the addresses and choose
**Test again** or **Test and connect** to save and check the catalog. A same-origin edit keeps
the saved key. Re-enable any fallback switches you were using after the address change.
Verify Claude with a new **Ask one assistant** run because the catalog check only tests discovery.

Open **Settings → AI providers**, choose the proxy and refresh **Models**. For example,
`company.services.gpt_terra_latest` appears as **GPT Terra (Latest)**. Unfamiliar families under the
same services prefix also get readable names. Requests and prices use the exact service ID.
Review **Model for each tier**, set either or both options below, choose **Save changes** and start a new run.
Both switches default to off. Changing the saved route clears them.

- **Switch tiers when budget runs out** covers the Claude and Codex lead, native subagents and reports
  on their own proxy sessions. An explicit gateway rejection for a model or tier marks that model
  exhausted for this run on this proxy. Other agents on that proxy can avoid it on their next request.
  The model list does not expose balances. An ordinary rate limit, an account limit, a message hint
  or contradictory scopes cannot trigger this switch.
- **Retry delegated Codex work after server errors** is separate. After a confirmed Codex retry and
  another structured `server_error` for the same delegated turn, OrgAI can try one alternate model.
  This leaves the lead and other agents alone and does not mark the original model out of budget.
- Candidates stay on the same proxy and protocol. The order is Most capable, Advanced, Standard, Fast.
  Each compatible mapping takes priority. When a mapping belongs to the other runtime, a compatible
  catalog entry can fill its tier. The fallback can cost more. Local holds, caps, pricing checks
  and a project's request for approval before escalation still apply. No cross-provider handoff occurs.
- The proxy resends only an early rejected request. It preserves the conversation, instructions and
  tool aliases, and changes the selected model. Output, tool activity or reported usage prevents replay.
  Setup helpers and headless runs stay outside this interactive recovery path.
- For the documented HTTPS `/ai-gateway/anthropic` route, OrgAI uses the [Databricks Claude Code
  gateway settings](https://docs.databricks.com/aws/en/ai-gateway/coding-agent-claude) and supplies the
  fixed coding-agent header. If the gateway rejects an optional reasoning setting or the observed
  adaptive-thinking and effort beta combination with HTTP 400, OrgAI can try the same model once with
  fewer optional fields. This applies to Messages requests before any output or reported usage.
  Tool schemas, safeguards, history and the model ID stay intact. For HTTP 400 or 422, check the route
  and recognized parameter in the run log. A validation failure does not trigger either model switch.
- A blocked MCP redirect is a separate event. A matching startup failure identifies a known, launched server.
  Check its direct MCP endpoint in **Tools and services**, and reconnect if Codex indicates that sign-in is
  required. A transport warning alone has no reliable server identity. OrgAI leaves cross-origin redirects
  blocked and omits the addresses and surrounding error text.
- Verified with local HTTP and event-stream fixtures, including Codex 0.179.0 and a blocked two-origin
  redirect. The historical enterprise response and affected connector cannot be established from the reports.

- Codex MCP scope and approvals (#76). Facts below were checked offline against the installed Codex 0.179.0
  (`codexScope.installed.test.ts`, `codexApproval.installed.test.ts`, run with `ORGAI_TEST_INSTALLED_CODEX=1`); live
  gateway behaviour of the whole flow was seen on the Databricks Unity Gateway in a desktop run, not in CI.
  - One app-server advertises every launched MCP server's tools to every thread. On a project with nine servers a
    normal report sent about 365 tool definitions (about 440 KiB, about 90k input tokens) in each request, which the
    gateway's terra and luna models answered with `server_error` while astra and sol accepted it. `codex.ts`
    `mcpScopeFor` now passes each thread (`thread/start` and `thread/resume` through `threadParams`; a resume must pass
    it again, Codex does not remember it) a `config` that turns off the launched servers the role is not granted
    (`mcpServersForRole`, the rule `mcpCallDenial` uses). `codexProtocol.ts mcpScopeConfig` writes dotted keys
    (`mcp_servers.<name>.url` or `.command`, plus `.enabled=false`): a thread override is validated on its own, so a
    disabled server restates its transport, and a nested `mcp_servers` object would replace the whole table. A report
    now sends a handful of tools and about 14-18k input tokens. `ORGAI_CODEX_MCP_SCOPE=0` turns it off. A scope Codex
    rejects is dropped for that thread and the run (warn, fail open). The run log says once per role which servers it
    keeps. A running thread keeps the tools it started with until its next restart (an MCP change restarts at idle);
    a new report uses the live grants at once.
  - This is the first time Codex limits a role to its grants: before, a role on Codex could reach every server
    (review M6). Roles with no `roles` list on a server still reach it.
  - MCP tool approvals. Codex asks (`mcpServer/elicitation/request`, `_meta.codex_approval_kind: "mcp_tool_call"`) for
    every tool that does not declare `readOnlyHint`, only under the `untrusted` and `on-request` policies. The adapter
    used to decline all of them ("user rejected MCP tool call"). `onMcpElicitation` now declines a server the role is not
    granted or a mode that denies approvals, accepts what a saved or session allow rule covers (`matchesMcpToolRule`:
    `mcp__<server>`, `mcp__<server>__*`, `mcp__<server>__<tool>`), and otherwise asks on a card, whose "always" offers the
    server-level rule for a server the user configured (as the Claude adapter does; a server an agent installed keeps exact
    tool rules). The answer never carries `_meta.persist`.
  - Under the `never` policy (bypassPermissions, dontAsk, plan) Codex blocks such a tool without asking. At launch
    `mcpApprovalLines` writes `default_tools_approval_mode="approve"` (bypass: every server) or per-server and per-tool
    `approval_mode="approve"` for what the saved allow rules cover (dontAsk only; plan stays blocked). A mode or rule change
    reaches it at the next restart.
  - Gateway diagnostics added with it: a failed Responses `server_error` on a report logs `Request: <KiB>, <n> tools ...`
    (numbers only) and, when recovery was skipped, `not retried: <reason>` with the first event types seen. The report
    recovery hold was raised from 32 KiB to 2 MiB (Databricks echoes the whole request in `response.created`), and a
    completion stamp on a failed envelope no longer counts as output. For Claude on the `/ai-gateway/anthropic` route, a
    400 that rejects `thinking.type.enabled` is retried once as `adaptive`, and the gateway remembers that model.
  - Open: the retry still tries the Most capable tier first, which can spend a budget-limited class (decision pending).
    The gateway's own reason for rejecting a large tool list is not known; a role granted many servers can still hit it.

- Proxy adapter boundaries: `claudeToolGateway.ts` maps overlong Anthropic tool names to collision-checked aliases
  of at most 64 characters, restoring canonical SDK names on JSON/SSE responses. `codexToolGateway.ts` flattens
  Responses namespace/function pairs into unique bounded aliases, maps historical calls and tool choice, and
  restores returned function calls before the app-server dispatches them. Canonical permissions and server grants
  remain in force, including calls denied by the Claude hook. Top-level short native functions retain their names.
  The per-session registry survives idle restarts/MCP changes; gateway shutdown aborts pending requests. Upstream
  URL/model ids/auth destinations remain configured values, with no redirects and bounded bodies/SSE frames.
  Fake-provider unit tests cover collisions, round trips, response-event paths and teardown. An offline installed
  Codex 0.166.0 app-server fixture using fake loopback Responses and MCP endpoints proves alias-to-original-tool
  dispatch with original arguments and replay of the same alias, exact AWS request ids and the real metadata
  fallback warning. No paid traffic was used; the deployed LiteLLM/Bedrock route remains unverified.

- Gateway connection resets (2026-12-08, a user's repeated "API Error: Connection dropped (ECONNRESET)" on a
  LiteLLM connection; on a proxy connection the CLI's `ANTHROPIC_BASE_URL` is this loopback gateway, not LiteLLM).
  Reproduced in `claudeToolGateway.test.ts` against the previous code with a loopback fake upstream, then fixed:
  - Server keep-alive: Node closes an idle client socket after `keepAliveTimeout` 5 s (+1 s buffer on Node 22.22),
    racing a client that reuses its pooled socket. Now `keepAliveTimeout = 0` (no idle close, no Keep-Alive hint;
    `close()` ends all connections). The race itself is timing-dependent; the test proves the socket now survives
    6.5 s idle and serves the next request. Whether the CLI's Bun client honours the hint is unverified.
  - Every failure after the first SSE event used to `destroy()` the socket. Now: an unknown tool name without the
    reserved `orgai_fn_` prefix passes through unchanged (direct-connection parity; the SDK answers an unknown tool);
    an unknown reserved alias is still refused. A final event lacking only its closing blank line is relayed. Any
    other mid-stream failure (truncated or non-JSON event, frame over 1 MB, upstream drop, idle timeout) ends the
    stream with Anthropic's in-stream error event, fixed text only:
    `event: error` / `{"type":"error","error":{"type":"api_error","message":"OrgAI provider gateway: the provider stream failed (<reason>)."}}`.
    How the CLI retries that event versus a reset is unverified. Codex keeps the reset (no `streamError`).
  - The fixed 10-minute cap per request cuts a stream that is still sending: a scratch run of the old code with the
    timer shrunk to 1.5 s gave the client ECONNRESET after 6 of 8 pings. (A real-time 630 s scratch run on Node 22.22
    was not cut, unexplained.) Now an idle timeout: 10 minutes with no upstream bytes, refreshed by every chunk.
  - The upstream call used `fetch`. Its documented undici defaults are 300 s headers and body timeouts, but scratch
    runs of the old code on Node 22.22 with a 305 s first byte and a 305 s silent gap mid-stream were NOT cut. What
    was reproduced: fetch does not retry when the proxy resets a pooled socket it reused (old code answered 502).
    Now node:http(s) with a per-gateway keep-alive agent (idle pooled sockets closed after 4 s, below uvicorn's 5 s;
    the agent timeout does not cut an active request, tested), gzip/deflate/br decoded (decoded bytes count against
    the 16 MB response and 1 MB frame limits, gzip and brotli bombs tested; another coding answers 502), redirects
    still refused (502), no client-library timeouts.
  - Stale-socket retry (Reviewer follow-up M1): a reset (ECONNRESET/EPIPE) of a reused pooled socket before any reply
    is retried once, only when it arrives within `STALE_SOCKET_RETRY_WINDOW_MS` (1 s) of the write, and the retry is a
    one-shot connection (`agent: false`, same TLS defaults) so it cannot land on another stale pooled socket. The proxy
    may already have received the first attempt (a proxy can forward a request and then reset), so a retry can still
    mean a second billed request; the window keeps that to resets that look like a stale socket. Not retried
    (tested): a fresh socket, a reset after the window, after response headers or mid-stream, after the agent's
    request was aborted; a reset retry gives exactly two attempts then 502.
  - Bounds and memory (follow-ups M2, L1-L3): the request is read, parsed, mapped and serialized in one helper; only
    the serialized bytes (dropped once written) and the names map outlive it, so a 32 MB request is not held for the
    whole stream (by construction, no heap test). A 403 or 404 answers `Connection: close` (tested), so a caller
    without the secret path cannot hold a connection open; `server.maxConnections` is `GATEWAY_MAX_CONNECTIONS` 256.
    An upstream failure after `message_stop` was relayed ends the stream cleanly without the error frame and is still
    reported (tested). `UPSTREAM_TOTAL_MS` (60 min) is a total backstop per request on top of the idle limit (tested
    with shrunk limits).
  - Environment proxies: the gateway's node:http(s) agents (and the one-shot retry) do not read `HTTPS_PROXY` /
    `NODE_USE_ENV_PROXY`; a gateway that must reach the proxy through an outbound HTTP proxy is not supported. Whether
    fetch would have honoured `NODE_USE_ENV_PROXY` under Electron's Node is unverified.
  - Request body limit raised from 16 MB to the Messages API's 32 MB. `headersTimeout` 15 s and `requestTimeout`
    60 s apply only while a request is being received (tested with shrunk limits: neither cuts a long response nor
    an idle kept-alive socket). SSE comment and ping frames were and are forwarded (tested).
  - Diagnosis: `startProviderToolGateway(..., { onFailure })` reports `{ phase, reason, status? }` (fixed enums in
    `GatewayFailurePhase` / `GatewayFailureReason`); a client hanging up is not reported. Claude and Codex wire
    `gatewayFailureLogger` to one run-log warn line per failure, at most 3 a minute, e.g.
    `Proxy gateway failure in relaying the proxy's response (upstream-dropped). The agent sees this request fail with a provider error.`
    and, at the next failure after a full minute, `Proxy gateway: N more failures in the minute before were not logged.`
    Upstream non-2xx replies are logged with their status (`upstream-http-error, HTTP 529`).
  - Issue #74 follow-ups (2026-12-08, `claudeToolGateway.test.ts`, `activity.test.ts`, `claudeConnectionError.test.ts`,
    loopback fakes and fake SDK events only):
    - Error types: an upstream in-stream `type: "error"` event and a non-2xx JSON body keep `error.type` when it is in
      `RELAYED_ERROR_TYPES` (overloaded_error, rate_limit_error, authentication_error, permission_error,
      invalid_request_error, not_found_error, request_too_large, timeout_error, api_error); anything else, a non-JSON
      body (a CDN's HTML 524 page) or a body over 64 KB gives `api_error`. The message stays fixed
      (`Provider request failed.` in-stream, `Provider request failed (HTTP <status>).` for non-2xx); upstream text is
      never relayed. Status and `retry-after` pass through unchanged (529, 503, 524, 429 tested). Auth: a relayed
      `authentication_error` is what a direct connection would show; it is not newly spoofable by a model (only the
      proxy writes error events) and `isAuthFailure` / `authFailureFrom` are unchanged (tested).
    - Failures before any response header: upstream timeout 504 `timeout_error` "OrgAI provider gateway: the proxy did
      not answer in time."; unreachable or reset 502 `api_error` "... the proxy could not be reached or closed the
      connection."; request over 32 MB 413 `request_too_large` "... the request is larger than the 32 MB limit.";
      invalid request JSON or tools 400 `invalid_request_error` "... the request is not valid JSON or has invalid
      tools."; anything else 502 `api_error` "... the proxy's response could not be relayed (<reason>)." (`preHeaderAnswer`).
      How the CLI retries each status and error type is unverified live (OrgAI's own `apiErrorFrom` treats 504 / 502
      as transient and 400 / 413 as lasting).
    - `onFailure` also carries `elapsedMs` (from the request reaching the gateway), `route` (`messages`,
      `count_tokens`, `responses`, `compact`) and `code` (Node error code from a fixed allowlist: ECONNRESET,
      ETIMEDOUT, ECONNREFUSED, ENOTFOUND, EPIPE, EAI_AGAIN, EHOSTUNREACH, ENETUNREACH, ECONNABORTED; TLS and
      certificate codes as `tls`; any other `other`; absent for the gateway's own timeout). Line, e.g.
      `Proxy gateway failure in relaying the proxy's response (upstream-dropped, ECONNRESET) on messages after 61235 ms. The agent sees this request fail with a provider error.`
      Main log: no extra hook was needed. The adapters' `this.log('warn', ...)` is a run `log` event, and
      `logRunEvent` (`src/main/log.ts`) already writes every warn/error run log to main.log as `run <id>: <line>`.
    - Transcript wording (Claude, proxy sessions only): an assistant message the SDK flagged with `error` whose text is
      the CLI's connection-error wording (`isProviderConnectionError` in activity.ts: anchored at "Connection dropped
      (...)", "Connection lost before a response was produced", "Connection lost mid-response" after an optional
      "API Error:", or "API Error: ... Check the gateway set in ANTHROPIC_BASE_URL, then try again."; one line, at most
      400 characters) is shown as a harness system line for the root or the report:
      `The proxy connection <name> dropped the response. OrgAI retries this by itself; if it keeps happening, check the proxy or the network in front of it.`
      A failed report's summary with that text reads the same. The CLI's text goes to the run log (and main.log) only,
      redacted (`Provider connection error[ for <agent id>]: ...`). The SDK message is not changed, so
      `apiErrorFrom` and the retry see the same error code and result (tested). The CLI's exact strings come from the
      issue's report; they were not found in the installed SDK package (the CLI is a native binary), so a wording
      change in a CLI update would show the CLI's text again (no harm beyond that).
  Unverified live: the user's LiteLLM deployment, the CLI's handling of the error event, and resets produced by
  LiteLLM itself or the network between the gateway and the proxy (those now log `upstream-dropped`).

- In-stream error events (issue #76, 2026-12-10; a Codex run on a LiteLLM connection ended "stream disconnected before
  completion: Provider request failed." after five reconnects: the proxy answered `POST /responses` with HTTP 200 and
  an SSE `error` / `response.failed` event, and the gateway replaced its code with `api_error`).
  - Reporting: `GatewayFailureReason` `upstream-error-event` (phase `stream`) fires for an in-stream `error` event
    (Claude route) and an `error` / `response.failed` event (Codex route), via `ProviderGatewayProtocol.errorEvent`.
    The event is still relayed; at most one report per request, so an error event and then a dropped stream report
    once, as the event. After an `upstream-error-event`, a later failure reason in the same request (a drop, an invalid
    or oversized event) is not reported; the agent still gets the cut or error frame. `GatewayFailure.upstreamCode`
    holds the event's code only when it is on the route's report allowlist (`RELAYED_ERROR_TYPES` for Claude,
    `REPORTED_RESPONSES_ERROR_CODES` for Codex; exact match, the constant's own string via `allowlisted`, so keys such
    as `__proto__` or `toString` never match); otherwise it is absent. `gatewayFailureLogger` adds it to the fixed line, e.g.
    `Proxy gateway failure in relaying the proxy's response (upstream-error-event, context_length_exceeded) on responses after 12 ms. ...`,
    and drops any value outside `[a-zA-Z_]{1,64}` as a second guard. The same classification covers JSON
    and streamed errors. Non-2xx replies retain their status. Only validated retry delays pass through.
    Databricks `error_code` and Responses `code` values are matched against fixed lists. A known field name
    and a category hint may be reported. Upstream message text is never relayed or logged.
  - Two Codex allowlists (review M1, `codexToolGateway.ts`): `RELAYED_RESPONSES_ERROR_CODES` (sent to Codex as they
    are) = context_length_exceeded, invalid_prompt, model_not_found, content_policy_violation,
    api_key_spend_limit_exceeded, project_spend_limit_exceeded, organization_spend_limit_exceeded, rate_limit_exceeded,
    slow_down, api_error. `LOG_ONLY_RESPONSES_ERROR_CODES` = insufficient_quota, credit_balance_exhausted.
    `REPORTED_RESPONSES_ERROR_CODES` also includes proxy rejections and transient gateway errors. Explicit
    lasting request rejections use the terminal `invalid_prompt` signal with fixed text. Log-only and unknown
    codes reach Codex as `api_error`.
  - Codex relay: `decode` keeps a relayed code (`error`: top-level `code`, else `error.code`; `response.failed`:
    `response.error.code`). All other codes follow the policy above. An `error` event now carries
    the code both top-level (the Responses shape, as before) and in a nested `error` object: Codex 0.172.0 reads an
    `error` event's code only from `event.error` (`process_responses_event` / `parse_error_event`), so the old
    top-level-only event was ignored and Codex saw the stream end without `response.completed`.
  - Allowlist evidence. Source read with `gh api repos/openai/codex/contents/...?ref=rust-v0.172.0` (installed
    `@openai/codex` 0.172.0): `codex-api/src/sse/responses.rs`, `sse/responses_error.rs`, `codex-api/src/error.rs`
    (`parse_terminal_provider_error`), `codex-api/src/api_bridge.rs`, `protocol/src/error.rs` (`retry_policy`).
    Then confirmed against the installed binary offline: `codexInstalled.test.ts` "installed Codex behind the gateway"
    (opt-in, `ORGAI_TEST_INSTALLED_CODEX=1`, Windows; app-server -> gateway -> loopback fake, `stream_max_retries=1`)
    counts requests and reads the failed turn's `codexErrorInfo`:
    - one request, turn failed (never retried): context_length_exceeded (`contextWindowExceeded`), invalid_prompt and
      content_policy_violation (`other`), model_not_found (`modelNotFound`), api_key / project /
      organization_spend_limit_exceeded (`*SpendLimitExceeded`); the same for an `error` event with
      context_length_exceeded. When relayed as they are (5e946b32), insufficient_quota and credit_balance_exhausted
      also failed at once as `usageLimitExceeded`, on `response.failed` and on an `error` event; since review M1 they
      reach Codex as `api_error` and the test expects 2 requests for them;
    - retried with backoff: rate_limit_exceeded and slow_down (`rateLimitExceeded`, "rate limit exceeded: ..."), and
      api_error or any unknown code ("stream disconnected before completion: Provider request failed.", `other`,
      the issue's message). An `error` event with an unknown code is ignored by Codex (the stream then ends early).
    - Against the brief's unverified list: context_length_exceeded, insufficient_quota and invalid_prompt fail at once (confirmed);
      usage_not_included also does but is left out, because Codex then says "To use Codex with your ChatGPT plan,
      upgrade to Plus", wrong on a proxy; rate_limit_exceeded is retried (confirmed); server_is_overloaded and
      policy_capacity_unavailable are retried only with a retry-after (`RetryPolicy::ServerDirected`), which the
      gateway does not relay inside an event, so relaying them would make them final; left out (tested: 2 requests).
  - OrgAI side effects of the relayed codes (adapter code read, not changed): `usageLimitExceeded`, and
    `rateLimitExceeded` once Codex stops retrying, set `usageLimit` in `codexEvents.ts` (`error` case), so
    `onUsageLimit` logs "Codex usage limit reached ..." and calls `ctx.rateLimited`; at the root turn's end the adapter
    stops the session (`codex.ts` `rootTurnCompleted`), and RunManager turns that end into `paused` with
    `autoResume: true` until the reset time, or for `DEFAULT_PAUSE_MS` (5 minutes) when none is known (a proxy
    connection is expected to give none; unverified live), cancelling pending cards at each pause. On resume a
    lasting refusal pauses again, with no limit. For rate_limit_exceeded / slow_down that is the intended behaviour
    (a rate limit usually clears). Before, these failed the turn as `other`.
  - Why quota codes are log-only: relayed, insufficient_quota and credit_balance_exhausted became
    `usageLimitExceeded` (installed-binary test), which pauses and auto-resumes as above; for a proxy key that stays out
    of quota that is an endless unattended loop. As `api_error` Codex retries (`stream_max_retries`), then the turn
    fails, as before issue #76 (installed-binary test 2026-12-10: 2 requests with `stream_max_retries=1`, turn failed
    with `codexErrorInfo` `other`, "stream disconnected before completion: Provider request failed." on
    `response.failed`, "... stream closed before response.completed" on an `error` event, which Codex ignores with
    `api_error`; `other` is lasting for `codexFailureTransient`, so no OrgAI provider-recovery retry). The spend-limit
    run the same day: 1 request each, `apiKeySpendLimitExceeded` / `projectSpendLimitExceeded` /
    `organizationSpendLimitExceeded`. The report, logger line and user line still name the code; the
    user line says Codex retries briefly, the turn then fails and the run does not wait for quota or credit.
  - Spend-limit codes stay relayed: Codex maps them to `apiKeySpendLimitExceeded` / `projectSpendLimitExceeded` /
    `organizationSpendLimitExceeded` (installed-binary test, one request, turn failed). `codexEvents.ts` sets
    `usageLimit` only for `usageLimitExceeded` and a final `rateLimitExceeded` (`codexEvents.test.ts` "0.172.0 spend-limit and policy error infos are plain failures ...":
    `usageLimit: false` for all three), and `codexFailureTransient` treats them as lasting (`codexExec.test.ts`
    `LASTING_INFOS`), so the turn fails once with no pause and no provider-recovery retry. contextWindowExceeded and
    modelNotFound are lasting too.
  - User line (Codex adapter, `upstreamErrorEventNotifier` in `codexToolGateway.ts`, wired in `codex.ts` `buildLaunch`
    beside the logger): a run-log warn naming the connection's display name (`RunConnection.name`, control characters
    removed, at most 80 characters, "proxy" when unnamed; never its URL or key) and the code with plain advice, e.g.
    `The proxy connection Team LiteLLM answered with error code context_length_exceeded. The conversation is longer than the model accepts: start a new session or pick a model with a larger context window.`,
    or, with no allowlisted code, a prompt to check the model and Responses endpoint. At most once per code,
    field and hint a minute and at most 3 lines a minute in all (review L2; lines over the
    cap are counted and summed up in one line at the next logged event a minute or more later, as
    `gatewayFailureLogger` does). The Claude adapter gets the logger line only.
  - Checked by `codexToolGateway.test.ts` (loopback fake upstream: relayed, log-only, unknown and hostile codes
    including `__proto__` / `constructor` / `toString` / `hasOwnProperty`, top-level and nested `error` events, error
    then drop, ordinary events, line builder, per-code and overall rate limit), `claudeToolGateway.test.ts`
    (in-stream error report once with type, hostile types and keys, error then drop, logger with and without code),
    `codex.test.ts` (fake app-server plus loopback proxy: the user line and logger line in the run log, no upstream
    text, URL or key in any event) and the offline installed-binary test above. Live LiteLLM/Bedrock unverified.

- Responses namespace compatibility evidence: installed Codex 0.166.0 sends MCP tools as a namespace plus nested
  function names. An offline app-server capture observed namespace length 52 and nested names 60/61/5; the combined
  name is not one Codex function name. LiteLLM commit `7bcc46246bb977aa206f23860b6aefc0d0101e23`
  [Responses transformation](https://github.com/BerriAI/litellm/blob/7bcc46246bb977aa206f23860b6aefc0d0101e23/litellm/responses/litellm_completion_transformation/transformation.py)
  lines 2889-2892 joins namespace + `__` + function (52 + 2 + 60 = 114), and history replay repeats that join
  (2694-2699). Its Bedrock `make_valid_bedrock_tool_name` sanitizes characters without imposing a 64-character cap
  (`factory.py` 5768-5790, 5927-5939). This proves the upstream compatibility path; attribution of the user's
  incident remains unverified because the deployed LiteLLM version and complete serialized failing request are
  unavailable. The pasted 60-character name alone is within the provider limit.

- Generic proxy reporting (2026-11-10): `ProxyConnection.litellmFeatures` and create input's optional boolean
  override the legacy immutable `kind` reporting default. Missing keeps `kind === 'litellm'`; explicit false
  disables LiteLLM metadata and spend requests, explicit true enables those existing endpoints. Creation defaults
  to `openai-compatible`; legacy `litellm` ids and SecretStore keys are retained. No endpoint capability probing
  occurs without opt-in. Validated by connection service/discovery, settings normalization and IPC argument tests.
- AWS dotted ids such as `us.openai.gpt-6.1-terra` classify as OpenAI and retain their exact catalog/request id.
  Missing context and prices remain absent (catalog/proxy unit tests). This is separate from Codex's installed
  0.166.0 binary warning: `Model metadata for ... not found. Defaulting to fallback metadata; this can degrade
  performance and cause issues.` The binary exposes `model_catalog_json`, but a models list plus optional LiteLLM
  prices/context is not a verified full Codex metadata catalog. The warning is an upstream fallback rather than
  proof of request failure; an authoritative Codex catalog or upstream recognition is needed to remove it safely.
  No model-id normalization or fabricated catalog is used. Live AWS requests remain unverified.
  The Codex adapter retains the first native fallback warning and adds one bounded session diagnostic explaining
  that the warning alone is not a failed request and asking for authoritative `model_catalog_json` metadata.
  Both installed warning spellings are recognized; repeated warnings do not repeat the guidance (fake app-server
  regressions). Unknown-model metadata warnings are not eliminated for models absent from Codex's catalog.

- Model-agnostic defaults: every default is a tier ('top' | 'deep' | 'everyday' | 'fast', `ModelSetting`) resolved
  through the connection's `tierModels` (`defaults.ts` `modelForTier` / `resolveModelSetting`), never a vendor alias.
  The default chart, `newProject`, built-in roles (fallback 'inherit'), run titles, org chart proposals and the drafter
  (`draft.ts` `toRoles` maps tier names per connection) follow it. Near the plan limit, deep/top spawns move to the
  everyday tier (`Project.preferEverydayNearLimit`, unset = automatic, see Self-configuration; the legacy
  `preferSonnetNearLimit` is mirrored on renderer saves).
  Verified by unit tests.
- A legacy Claude alias that cannot resolve through a tier resolves to undefined outside Anthropic. An exact
  alias-shaped catalog ID on that connection remains usable. The shared defaults tests cover both cases.
- Proxy model labels: `makeDiscoveredModel` uses an explicit non-empty provider label (Codex `model/list`, Claude SDK list), else `friendlyModelName(id)` from `src/shared/modelNames.ts` (pure, strips routes, Bedrock regions/vendors, `-v1:0`, Vertex `@date`, trailing dates; spells Claude, GPT, o-series, Gemini, Llama, Mistral, DeepSeek, Qwen with a version, Grok; an unknown id such as `team-fast` stays as written). The id stays exact everywhere (run, settings, pricing, permissions, tier inference). `uniqueModelLabels` (catalog.ts, applied in `buildLiteLLMModels`, `fetchProxyModels`, `mockProxyModels`) disambiguates colliding labels with route/date in parentheses, then the raw id. Checked by `modelNames.test.ts` and `catalog.test.ts`; live proxy lists unverified.
- Model discovery: Anthropic via `ClaudeAdapter.listModels` (SDK `supportedModels()`, typings 0.3.312 sdk.d.ts:3096,
  no prompt, `strictMcpConfig`, 10 s timeout). The live list (whether it has 'default', which ids, descriptions that
  feed `catalog.ts` `tierFromDescription`) is UNVERIFIED: `scripts/smoke-models.mjs` (token-free, spawns the CLI)
  has not been run. Anthropic `/v1/models` is not used. The scheduled refresh and autoTiers are unit-tested only.
- Community prices (LiteLLM's public JSON) are unit-tested with a fake fetch; the live JSON shape is unverified.
- Connections and adapters are separate. The connections are `anthropic`, `openai` and `litellm`, and the adapters are
  `claude` and `codex`. `adapterForProject` (`src/shared/defaults.ts`) picks the adapter from the connection, or for
  a proxy from the root role's model family. An inherited or absent root or an inherited role on another
  proxy uses Codex when that proxy has a nonempty catalog served entirely by Codex. Mixed and empty
  catalogs retain their fallback. The shared defaults tests cover these routes. Mixed families (owner decision 2026-11-03; one connection per project
  stays): on LiteLLM the orchestrator's model picks the adapter and reports may run any model the proxy serves;
  `adapterForProject` still lists them in `mismatched` (meant for an informational notice; the renderer's `project-start-refusal` now follows `lib/remap.ts` `projectStartRefusal`, see Renderer "Multi-provider org charts") and RunManager
  `choose` logs one info line naming them and starts. `defaults.ts` `mixedFamilyRefusal` refuses a work run before
  it exists only when a LiteLLM root has no family ('inherit' or no roles) while reports need the other adapter
  ("...has no model of its own... Give the orchestrator a model."), or on anthropic / openai with a role of another
  family (their catalogs are single-family, so this cannot come from a picker; unit-tested invariant). Setup-like
  runs never check. The Claude adapter passes a report's model id unchanged to `AgentDefinition.model` (no alias
  table; `ANTHROPIC_DEFAULT_*_MODEL` still maps tier aliases) and the Codex adapter starts a report thread on its
  role's id through the `orgai` provider (`codexModelFor` still drops tier names and bare Claude aliases such as
  'sonnet', so such a report inherits its parent's model). Agent import warns only for the no-root-family case.
  Verified by unit tests (types.test.ts, runManager.test.ts, codex.test.ts, claude.test.ts). Unverified live: Claude
  CLI tool calling against a non-Claude model behind the proxy, and LiteLLM serving `/v1/responses` for non-OpenAI
  models on the Codex side (`scripts/smoke-litellm.mjs` can check later, with consent).
  `ConnectionService.runConnection` builds the per-run `RunConnection` (env, API key, Codex home). Verified by unit tests.
- Anthropic connection tier variables (run staffing, spec 4.3; `service.ts` `anthropicTierEnv`): for a project whose
  staffing mode is automatic (`staffingModeOf(project) === 'auto'`), the Anthropic connection's run env sets
  `ANTHROPIC_DEFAULT_{FABLE,OPUS,SONNET,HAIKU}_MODEL` like a proxy, for each tier it maps to a concrete model id
  (a value that is itself an alias or tier name is skipped), so an alias the spawn hook writes means the connection's
  model for that tier. `Project.staffing: 'fixed'` and calls without a project (one-shot helpers) set none.
  `runConnectionFor` adds them for a bridged Claude role on the Anthropic connection under a project on another
  connection (it passes no project there, to keep the project's auth out). Checked by unit tests (`service.test.ts`
  "run staffing") and, for the variable itself, smoke check 10 (`scripts/smoke-staffing.mjs`, sdk-facts.md): only
  `ANTHROPIC_DEFAULT_SONNET_MODEL` on a Max login is live-verified; the other three and an API-key login are
  unverified. The Claude session's staffing map (`claude.ts` `claudeStaffingTierModels`) fills unmapped tiers from
  `ANTHROPIC_BUILTIN_MODELS` on this connection, so the plan guard keeps working with `everyday` unmapped.
- Multi-provider org charts (2026-11-07; docs/design/multi-provider.md, ARCHITECTURE.md "Multi-provider org charts (bridged reports)"):
  - `Role.connection` is read only through `roleConnection`; the root always uses the project's connection.
    `AdapterChoice.bridged` lists roles that run in a child session (runtime/bridge.ts `BridgedSessions`) on their own
    adapter and RunConnection (`ConnectionService.runConnectionFor`).
  - Claude and mock start a bridged role with `delegate_agent`. Codex starts it through `spawn_report`, which calls
    `ctx.bridge.spawn`.
  - A child ctx has `bridgedChild` set: no root-audience tools, a report prompt (`PromptFlags.bridged`) and no
    worktree. Adapters pass `bridgedRoles`, `bridgeVia` and `bridged` to buildRolePrompt and never give a bridged role
    a native AgentDefinition or spawn.
  - Mock marker: `[mock:bridged]`.
  - `delegate_agent` `background: true` (orchestration-efficiency 4.2, 2026-11-10): the tool answers with the handle once
    the child exists and hands the result (`bridgedResultText`) to `HarnessToolHooks.backgroundDelegation.ended`; the
    adapter (Claude, mock) counts it as a live report (`liveReports`, `lastReportEndedAt`, `settlement().quiescent`)
    and delivers it as a harness message (Claude `notifyOrchestrator`). It runs in the foreground, with "Ran in the
    foreground (<reason>)." first, for a non-root or unconfirmed caller, a required delegation (`receiptBearingSpawn`)
    or no hook. A child the harness stopped (`BridgeSpawnResult.stopped`: interrupt or run end) or a result while held
    waits for the user's next message (heldNotices); nothing is delivered once the session is ending. Mock marker
    `[mock:bridged-bg]`.
  - Verified by unit tests, fakes and the mock only; nothing live.
- Proxy connections (2026-11-06; ARCHITECTURE.md "Proxy connections"): the single LiteLLM connection became `AppSettings.proxies` (`ProxyConnection`, kind 'litellm' | 'openai-compatible', at most 20); older text in this file that says `connections.litellm` / `'litellm'` means "a proxy" now (the migrated original keeps id 'litellm' and its key). Use `connectionIds(settings)`, `connectionRecord` / `proxyOf`, `connectionName`, `isBuiltinConnectionId` (never `=== 'litellm'`); `CONNECTION_IDS` is built-ins only. IPC `connections:createProxy` / `removeProxy`, CLI `orgai connections proxy ...`, event `connections.changed`, mock host `mock-proxy.example.com` (key `mock-bad-key` is refused). Never put a real proxy host or key in code, tests or docs. Unit-tested only; the renderer still shows each proxy with the old LiteLLM card (compile fixes only) until the UI pass.
- Proxy CLI: `orgai connections proxy add --name Gateway --openai-url https://mock-proxy.example.com/v1` stores
  that normalized URL in both existing base fields. Add and edit accept either `--base-url` or
  `--anthropic-url`. Passing both is a usage error. Supply `--base-url` and `--openai-url` together for
  separate endpoints. Use the proxy ID from `orgai connections list` with `orgai models --help`'s connection flags.
  The CLI unit tests and mock `e2e/cli-connections.mjs` cover the flags and saved addresses.
- Proxy edits clear the old key and verify its absence before storing a new origin. Shared CLI sessions serialize
  endpoint edits and key updates with the data-folder write lock. Network calls use a consistent snapshot of the
  addresses and key. Stale probe, discovery, and spend results are discarded, including results from an earlier
  proxy in a batch. The spend response omits the proxy-controlled key alias, and duration text that echoes a
  credential is discarded. A nonempty key save must include
  the three saved address fields in `ConnectionSecretInput.expectedRoute`. An absent optional URL equals an
  empty one. A stale save is refused without retry and asks the caller to reload. The CLI binds the write to
  the first connection record it reads. Environment keys are removed before host startup, and piped keys are
  read after that first record. Clearing a key needs no route. Proxy service, IPC, and CLI unit tests cover
  refused stale writes, failed revocation, shared lock contention, and stale probe results.
- Proxy address edits through `connections:update` submit the saved addresses as a top-level `expectedRoute`.
  The dispatcher allows omission when the submitted addresses equal the stored addresses. Main compares the expectation
  under the data-folder lock before changing settings or clearing a key, and keeps it out of saved and returned records.
  A stale tier submission from the CLI, TUI or desktop is refused when it would restore an old route. The real dispatcher
  test checks the stale refusal, the saved route, and the newer vault key. CLI unit tests check address flags and refusal text.
- A CLI environment overlay key is bound to the proxy's startup route under the data-folder lock. A different route
  refuses the overlay for run launch, probes, discovery, and spend. The shared-session unit test moves the route and
  saves a new key in one session, then checks that the other session's overlay reaches no endpoint.
- Proxy discovery refuses model IDs containing the raw key or SHA-256 before trimming or deriving fields. It omits
  credential-bearing owners and enrichment. A short key can coincide with a legitimate ID substring and prevent that ID
  from being listed. Fake-fetch unit tests check embedded matches and unaffected IDs. The legacy `models.json` format
  cannot establish that its proxy rows were filtered, so main skips them and clears their freshness stamps for discovery.
  Built-in entries still load. The proxy service test seeds a legacy cache, lists before discovery, and checks the new file.
  Main identifies old model IDs that match a credential currently readable for the proxy and withholds references from
  settings, connection and project reads. Affected roles use `inherit` in the read view. Startup leaves the saved chart
  and settings intact. The next catalog write records separate digests of quarantined IDs so later sessions can keep
  withholding them after the original cache is gone. The cache also keeps fingerprints for unresolved legacy IDs and
  checks those references against the current route-bound key at read time, including immediately after key restoration.
  A historic key that remains unavailable cannot establish which saved references were echoes. IPC restart and restored-key
  tests cover credential quarantine and verify that the saved tier and role mappings are not rewritten.
  Discovery also omits numeric context or prices that exactly match the key before or after numeric conversion.
  Live provider behavior is unverified.
- Codex proxy runs receive catalog IDs served by Codex and omit tier entries that map to Claude. An explicitly OpenAI-owned exact bare legacy alias is classified
  as OpenAI. Its name alone supplies no OpenAI tier. Full Claude IDs and unowned bare aliases retain Claude routing.
  Fast title selection uses the same filtered tiers. Everyday one-shot completions use that run mapping or a compatible
  role model on the same proxy. Proxy service and recording-adapter unit tests verify the routing.
- Proxy tier suggestions use provider recommendation followed by catalog order. Explicit mappings are kept
  under the existing rules. The catalog unit tests cover mixed-family ordering.
- Default connection: `projects:create` passes `ConnectionService.prepareNewProject` to `ProjectStore.create`.
  Sparse Codex or proxy mappings resolve locally to the nearest mapped tier, subject to the project's stronger-model
  approval setting. Roles keep their desired tier. A project stays on Anthropic if no usable mapping can serve
  the chart. The service unit tests cover the saved provider and role models, sparse OpenAI mappings,
  and stronger-model approval. Live provider behavior is unverified.
- Child env isolation (`src/main/runtime/childEnv.ts` `isolateClaudeEnv`, used by claude.ts `buildEnv`,
  `completionEnv` and `probeUsage`, and by `claude auth status`): the inherited env loses every routing, model,
  gateway and cloud-provider variable (`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_MODEL`,
  `ANTHROPIC_SMALL_FAST_MODEL`, `ANTHROPIC_DEFAULT_*`, `CLAUDE_CODE_SUBAGENT_MODEL`, `CLAUDE_CODE_USE_*`,
  `ANTHROPIC_{BEDROCK,VERTEX,FOUNDRY,AWS}_*`, `ANTHROPIC_CUSTOM_HEADERS`, `ANTHROPIC_BETAS`, `ANTHROPIC_PROFILE`,
  the workload-identity family `ANTHROPIC_{IDENTITY,SERVICE_ACCOUNT,WORKSPACE,FEDERATION}_*`,
  `ANTHROPIC_ORGANIZATION_ID`, `ANTHROPIC_UNIX_SOCKET`, `AWS_BEARER_TOKEN_BEDROCK`, `CLOUD_ML_REGION`,
  `VERTEX_REGION_*`, `CLAUDE_CODE_SKIP_*_AUTH` and every `CLAUDE_CODE_{DISABLE,ENABLE}_*` behaviour switch). Only the
  connection's env (or OrgAI's own settings, merged after isolation) sets them. The bundled CLI of SDK 0.3.312 names
  about 80 `CLAUDE_CODE_DISABLE_*` and 30 `CLAUDE_CODE_ENABLE_*` switches (grep of the SDK package): gateway and
  API-surface ones (`DISABLE_EXPERIMENTAL_BETAS`, `DISABLE_ADAPTIVE_THINKING`, `ENABLE_GATEWAY_MODEL_DISCOVERY`, `ENABLE_FINE_GRAINED_TOOL_STREAMING`, `ENABLE_PROXY_AUTH_HELPER`,
  `DISABLE_AUTH_REFRESH_LOCK`, `ENABLE_XAA`, `DISABLE_LEGACY_MODEL_REMAP`...), feature toggles and terminal UI ones
  (`DISABLE_MOUSE`, `DISABLE_TERMINAL_TITLE`...) that a headless SDK run does not need. OrgAI sets none of them
  (it sets only `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` / `_MAX_CONCURRENT_SUBAGENTS`, and on work runs
  `CLAUDE_CODE_DISABLE_BUNDLED_SKILLS=1`, added after isolation). The explicit allows
  (`CLAUDE_CODE_ALLOWED_SWITCHES`) are `CLAUDE_CODE_ENABLE_TELEMETRY` (an organisation's OpenTelemetry opt-in;
  `OTEL_*` passes through) and the privacy opt-outs `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` and
  `CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY`. Kept as
  legitimate Anthropic auth sources: `CLAUDE_CODE_OAUTH_TOKEN` (and its refresh token) and `CLAUDE_CONFIG_DIR`.
  `ANTHROPIC_API_KEY` reaches a run only on the anthropic connection for an API-key project, through
  `RunConnection.env` (copied from the project's `auth.envVar`), so run titles get it too; `buildEnv` also copies
  the inherited `auth.envVar` value for a non-proxy API-key project. On LiteLLM the inherited
  API key, OAuth token (and refresh token) and `CLAUDE_CONFIG_DIR` (it holds the claude.ai login) are dropped, so
  only the connection's `ANTHROPIC_AUTH_TOKEN` authenticates. Drafts (no connection) keep an inherited `ANTHROPIC_API_KEY`. Verified by unit tests only; the
  bundled CLI's actual auth choice with this env has not been checked in a live run.
- Anthropic status (`anthropicAuth.ts`), checked token-free on the bundled CLI 2.1.312 (SDK 0.3.312) with a temp
  `CLAUDE_CONFIG_DIR`:
  - `claude auth status --setting-sources project` is rejected (unknown option); the global form
    `claude --setting-sources project auth status` is accepted. Verified.
  - With an `env.ANTHROPIC_AUTH_TOKEN` in the config dir's `settings.json`, plain `auth status` reports
    `loggedIn: true, authMethod: 'oauth_token'`; with `--setting-sources project` it reports `loggedIn: false,
    authMethod: 'none'` and exits 1 with the JSON still on stdout. Verified.
  - `authMethod` values seen: `claude.ai` (a /login), `oauth_token` (`CLAUDE_CODE_OAUTH_TOKEN` or an
    `ANTHROPIC_AUTH_TOKEN` env, indistinguishable), `api_key` with `apiKeySource`, `none`. Verified.
  - The project settings source reads `<cwd>/.claude/settings.json`, so the status runs in `os.tmpdir()`, never the
    home dir. The binary is the one resolver `runtime/claudeBinary.ts` `claudeExecutable(env)` (see Wave 7, Agent runtimes),
    run with `execFile` only, no shell, absolute path, no bare `claude` fallback; nothing resolved reports
    `claudeRuntimeMissingMessage`, and a `claude` found on PATH or in a well-known folder (`claudeWellKnownPaths`) is only
    named in the error (a .cmd / .ps1 one with "set ORGAI_CLAUDE_PATH to the claude executable it starts"). A CLI that rejects
    the flag is retried without it and its detail says user settings could not be excluded. The disconnected detail tells the
    user to run claude and /login, set an API key, or choose another default connection. Wiring is unit-tested with fake file
    systems and an injected runner.
- Auth failures in a run: `activity.ts` `isAuthFailure` and `authFailureMessage(connection)`. A failure is the SDK
  assistant `error: 'authentication_failed'`; the exact bare CLI reply "Invalid API key · Please run /login"
  (separator `·`, `-` or `.`, nothing else in the text), the only text match without an error flag; short text that
  starts with the CLI's wording ("API Error: 401", "OAuth token has expired"...) when the adapter reports an
  auth-related error (`isError`; a non-auth `errorCode` alone never counts); or auth words / 401 / unauthorized anywhere only with `isError`. The Claude
  adapter sets `isError` on an assistant message only for the codes in claude.ts `AUTH_ERROR_CODES`
  (`authentication_failed`, `oauth_org_not_allowed`, `cloud_credential_error`), never for rate_limit or
  billing_error, and on a result from `is_error`. The Claude adapter then ends the run
  `error` with that one-line message, writes a harness system row whose detail is the scrubbed raw text, and
  `complete()` throws it. `[mock:auth-fail]` drives the mock the same way. The live failure shape is unverified
  (from the 0.3.312 typings and the user's report).
- **Codex specialist reports and recovery**
  - For a review of a supplied artifact, call `spawn_report` with a non-writing leaf role, a self-contained brief,
    `isolated: true` and optionally `files` under the usual context-pack limits. The role must run locally in the
    parent's Codex app-server. Edit, Write, NotebookEdit, Bash, delegation and a bridged session are incompatible.
    Use ordinary reports for workspace exploration and implementation. The default behavior stays unchanged.
  - Isolation is a tool boundary. Briefs, explicitly supplied files and allowed team messages still convey data.
    Treat them as untrusted. Do not put secrets in the brief. The server must acknowledge isolatedDynamicTools
    before the first user turn. Verify that it is ephemeral with no persistence path, read-only without network
    access, no inherited instruction sources and approval policy never. Recheck the live reporting relationship
    and specialist definition before sending evidence. Never recover it by starting an unrestricted replacement.
  - The app-server's DynamicToolCallResponse carries contentItems and success. Keep structured receipts in text
    and validate their shape in the harness. The optional Code Mode outputSchema describes structuredContent,
    which this response type does not supply. An acknowledgement of dispatch does not establish task completion.
    The final `OrgAI: ` line contains a version 1 JSON object. Match the agentId from a spawn_report receipt
    to a report or bridged_report outcome (completed, failed or stopped). A message_agent receipt acknowledges
    delivery. Stopping a specialist blocks further tool dispatch while the interrupt is pending. A local report's
    resultChars counts UTF-16 units at the end of the human text before the two separator newlines.
    The truncated flag marks omitted content. Ignore receipt-like lines inside report data. Invalid metadata
    yields kind unavailable and leaves the readable message intact. Receipts convey status, never authority.
  - On ordinary continuation and MCP restart, request `thread/resume` with `excludeTurns: true`. The server retains
    conversation context. OrgAI uses the returned thread metadata and its own transcript without transferring a
    second copy of every turn. A metadata-list request would add a round trip and can return incomplete records.
    The account rate-limit query uses the loaded thread to select its provider. The reset window is account-wide.
- **Codex upgrade procedure** (last reviewed on 2026-12-18, 0.174.0 to 0.179.0)
  1. Check `npm view @openai/codex dist-tags.latest` and the [official releases](https://github.com/openai/codex/releases).
     Install each exact version in its own empty scratch directory with `npm install --prefix <dir> --ignore-scripts @openai/codex@<version>`.
     Use `node <dir>/node_modules/@openai/codex/bin/codex.js --version` to confirm the executable.
  2. With each launcher run `app-server generate-json-schema --out <stable>`, then repeat with `--experimental`,
     and run `app-server generate-ts --experimental --out <ts>`. Use fresh output directories and
     `git diff --no-index <old> <new>` for each pair. Check required fields, methods, defaults and server requests
     against codexProtocol, codexAppServer, codexEvents, codex, codexAccount and codexUsage.
     Read both Rust tags under codex-rs, especially app-server-protocol, protocol/src/error.rs and
     codex-api/src/{api_bridge,error,sse/responses,sse/responses_error}.rs. Prove retry and redaction behavior with
     offline fixtures before adding gateway codes. Check approval routing, reference folders and trust on resume.
  3. Update the exact dependency and lock including all six native aliases. Review the diff for unrelated npm edits.
     Only after compatibility review update CODEX_PINNED_VERSION in codexBinary.ts and its boundary tests.
     Keep this independent check so Dependabot cannot silently authorize another protocol. Update these notes and the stack entry.
  4. Run `npm ci`, `npm run typecheck` and `npm test -- --maxWorkers=1` with both `ORGAI_CODEX_INTEGRATION=1`
     and `ORGAI_TEST_INSTALLED_CODEX=1` set for Vitest. Confirm the installed cases execute on supported hosts.
     Run `node scripts/probe-codex-trust.mjs` and check every untrusted override keeps repo config, hooks and MCP disabled,
     including full access. Check the trusted positive control. Run `node --test --test-concurrency=1 scripts/build-npm-package.test.mjs scripts/verify-npm.test.mjs scripts/verify-pack.test.mjs`.
  5. Run `npm run build`, then the mock scripts under e2e (connections, multi-provider, model-switch and usage via
     `node e2e/<name>.mjs`). Obtain independent security review. After pushing green dev, dispatch CI on that SHA's branch
     for Windows and macOS checks and packaging. The push smoke job alone cannot verify either desktop.
     Obtain explicit consent before any live provider smoke.
  - **Protocol findings.** Both stable schemas have 110 client methods and 10 server requests. Experimental client
    methods grew from 191 to 196 with environment attach, metadata listing, image reads, unique directory creation
    and account session add. Both schemas add thread/sample/textDelta. No methods disappeared. New optional fields
    include dynamic function outputSchema, isolatedDynamicTools, useSearchMcp and rate-limit threadId. History listing
    uses new list-specific item and turn types with deferred content. OrgAI does not consume these listing APIs.
    The deprecated personality styles and ignored multiAgentMode are unnecessary for OrgAI's own effort and staffing.
    No new permission or tool capability is enabled by this upgrade.
  - **Security and errors.** [0.176.0](https://github.com/openai/codex/releases/tag/rust-v0.176.0) describes
    user approval defaults, while generated ApprovalsReviewer documentation allows automatic review for eligible
    sessions. Keep reviewer selection explicit. [0.178.0](https://github.com/openai/codex/releases/tag/rust-v0.178.0)
    protects overlapping workspace metadata and improves MCP cleanup. [0.179.0](https://github.com/openai/codex/releases/tag/rust-v0.179.0)
    separates unsandboxed retry approval and fixes read-only symlink handling and MCP recovery.
    The [HTTP bridge](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/codex-api/src/api_bridge.rs)
    maps spend_limit_reached under usage_limit_reached to gatewaySpendLimitExceeded. The SSE parser has no matching
    gateway_spend_limit_exceeded entry. Only the exact HTTP 429 pair crosses the gateway with fixed text and
    no upstream headers. The installed loopback suite targets the pinned Windows and macOS packages.
  - A [sandbox retry](https://github.com/openai/codex/pull/67933) reuses itemId. Check the callback's
    `sandbox-retry:` approvalId prefix on each upgrade because the schema describes the ID as opaque.
    After deny checks, OrgAI requires a one-time decision for that callback even with a matching shell rule.
    Keep command grants in OrgAI to avoid native cache reuse across escalation. In Auto mode Codex can still
    resolve a request internally before the client sees it.
  - Historical checks follow. Each describes the named release.
  - Move to 0.174.0 (Dependabot PR #78, 2026-12-11; crosses 0.173.x). `CODEX_PINNED_VERSION` / `CODEX_SUPPORTED_RANGE`
    are now 0.174.0 / 0.174.x (`codexBinary.ts`); 0.172.x and the never-tested 0.173.x are refused like any other
    untested version, except through `ORGAI_CODEX_PATH` (a warning). How it was checked, all token-free (no login, no
    model call):
    - `codex app-server generate-ts --experimental` of 0.172.0 (installed into a temp folder) and 0.174.0 diffed:
      `ServerRequest`, `ServerNotification` (method lists identical), `InitializeParams`, thread start / resume params,
      approval params, `SandboxPolicy`, the rate-limit shapes, `GetAccountResponse`, `ThreadItem` and `CodexErrorInfo` are
      unchanged. Additive: client methods `account/voiceSettings/read` and `/write`; optional
      `DynamicToolCallParams.supportedResultFormat` (`structuredContent`) with a new `DynamicToolCallResult` union whose
      first arm is the `{ contentItems, success }` reply OrgAI sends (`toolResponse`), so harness tool answers are
      unchanged; `durationMs` on MCP status updates; `promptWellbeingResults` in agentMessage `moderation`; hook
      `onFailure`; `ListMcpServerStatusParams.connectorId`; image `imageMetadata`; `FsGetMetadataResponse.sizeBytes`;
      `ThreadDeleteParams.savedSideChatIds`; a `--startup-oauth` gateway target and notification. Removed:
      `Config.client_search_provider` (`WebSearchProvider`) and the realtime `voice` param. Changed: `thread/guardianReview`
      now takes a `toolCall` and always returns an assessment. OrgAI sends, reads or calls none of the removed or changed
      shapes, so the adapter needed no mapping change (comment in `codexProtocol.ts`).
    - Real 0.174.0 binary: `ORGAI_CODEX_INTEGRATION=1 ORGAI_TEST_INSTALLED_CODEX=1` runs of `codexAppServer.test.ts`
      and `codexInstalled.test.ts` (loopback fake Responses and MCP endpoints) pass, 51 of 51, none skipped (Windows);
      `scripts/probe-codex-trust.mjs`: with the untrusted override every scenario (B in all four sandbox and approval
      combinations, C, E, G, G2, H dotted path, I old trust on disk) keeps a folder's config, hooks and MCP servers
      disabled; only the no-override danger-full-access case (A) and the trusted control (T) load them, as on 0.172.0.
      The no-login thread/start default model is still `gpt-6.2-sol`.
    - `codexToolGateway.ts` error allowlist: codex-api `error.rs`, `sse/responses_error.rs`, `sse/responses.rs` and
      protocol `error.rs` fetched at rust-v0.172.0 and rust-v0.174.0 (`gh api .../contents/...?ref=`) and diffed: identical
      bar one `ErrorEvent` field (`rejected_audio_file_ids`) dropped from `to_error_event`, so `parse_terminal_provider_error`
      and `retry_policy` read as before and the relayed / log-only code sets stand.
    - Release notes were not read; live behaviour with a model (turn event order, approvals in a real turn, the
      `supportedResultFormat` a real turn sends) is unverified.
  - Move to 0.172.0 (Dependabot PR #71, 2026-11-27; crosses 0.170.0 and 0.171.0). `CODEX_PINNED_VERSION` /
    `CODEX_SUPPORTED_RANGE` are now 0.172.0 / 0.172.x (`codexBinary.ts`); 0.169.x is refused like any other untested
    version, except through `ORGAI_CODEX_PATH` (a warning). How it was checked, all token-free (no login, no model call):
    - `codex app-server generate-ts --experimental` of 0.169.0 (installed into a temp folder) and 0.172.0 diffed:
      `InitializeParams` / capabilities, thread/turn start and resume params (bar one optional field), approval request
      params, `SandboxPolicy`, the rate-limit shapes and `GetAccountResponse` are unchanged. Additive: notification
      `thread/search/partial`; client methods `thread/search/stream`, `thread/search/cancel`,
      `thread/search/stream/cancel`, `thread/realtime/list`, `modelProvider/default/set`; optional
      `ThreadStartParams.daybreakProgramPropagationEnrolled`, `Thread.daybreakProgramPropagationEnrolled`;
      `environmentId` on mcpToolCall items, MCP status updates, elicitations and the MCP client calls;
      `AccountUpdatedNotification.reason`; an optional Bedrock `providerId` on login and setup; `approvals_reviewer` per app
      tool in `AppToolsConfig`; new `CodexErrorInfo` values `apiKeySpendLimitExceeded`, `projectSpendLimitExceeded`,
      `organizationSpendLimitExceeded` and `bioPolicy`. Changed: agentMessage `moderation.display`
      (`AgentMessageDisplay`) went from a flat `{ action, blockType, ... }` object to a `mode` union (show / hide /
      block). Removed: server request `currentTime/read` and `Project.position`. OrgAI reads none of the changed or
      removed shapes (it never answered `currentTime/read`, never reads `moderation` and never calls `project/*`), so the
      adapter needed no mapping change. The new spend-limit and `bioPolicy` values are parsed as plain failures, never a
      usage-limit hold, since a spend limit does not reset on a schedule (unit test in `codexEvents.test.ts`).
    - Real 0.172.0 binary: `ORGAI_CODEX_INTEGRATION=1 ORGAI_TEST_INSTALLED_CODEX=1` runs of `codexAppServer.test.ts`
      and `codexInstalled.test.ts` (loopback fake Responses and MCP endpoints) pass, 33 of 33, none skipped (Windows);
      `scripts/probe-codex-trust.mjs`: with the untrusted override every scenario (B in all four sandbox and approval
      combinations, C, E, G, G2, H dotted path, I old trust on disk) keeps a folder's config, hooks and MCP servers
      disabled; only the no-override danger-full-access case (A) and the trusted control (T) load them, as on 0.169.0.
      In those loaded cases `mcpServerStatus/list` still names the repo's server, so the probe's MCP signal survives
      the lazy MCP startup below.
    - Release-note items, judged from the types, the probe and adapter code: (1) optional stdio MCP servers with cached
      tool lists now start on their first tool call by default: OrgAI only logs `mcpServer/startupStatus/updated`
      failures and never waits on a ready status, so a failing server's warning may now arrive later in a run (when
      first called) instead of at thread start; whether the model still sees the cached tools before the start is
      model-facing and unverified. (2) Bedrock Runtime selection and per-tool app approval reviewers: OrgAI uses
      neither. (3) Provider errors arrive as soon as they are streamed and name the spend limit: see the error values
      above. (4) Interrupting a parent turn keeps queued child-agent replies: concerns Codex's native multi-agent
      threads, which OrgAI turns off; OrgAI's reports are its own threads. (5) Sandbox preparation, Linux sandbox mode
      and permission-profile changes: the `-c` overrides and thread/start policy OrgAI builds are still accepted by the
      real binary (integration tests above); whether the sandbox enforces the same limits in a real command is
      unverified (needs a turn). (6) The default catalog model is now `gpt-6.2-sol` (the probe's thread/start with no login
      reports it). When `codexModelFor` sends no model (a role on `inherit`, a tier name or a Claude alias), Codex's
      default applies, so such runs may now land on that model; which default a logged-in account gets is unverified.
    - Live behaviour with a model (turn event order, approvals in a real turn, lazy MCP start, moderated messages,
      spend-limit error text) is unverified.
  - Move to 0.169.0 (Dependabot PR #60, 2026-11-20). `CODEX_PINNED_VERSION` / `CODEX_SUPPORTED_RANGE` are now
    0.169.0 / 0.169.x (`codexBinary.ts`); 0.167.x is refused like any other untested version, except through
    `ORGAI_CODEX_PATH` (a warning). How it was checked, all token-free (no login, no model call):
    - `codex app-server generate-ts --experimental` of 0.167.0 (installed into a temp folder) and 0.169.0 diffed:
      `ServerRequest`, `ServerNotification`, `InitializeParams` / capabilities, thread/turn start and resume params,
      approval request params, `SandboxPolicy` and the rate-limit shapes are unchanged. Additive only: agentMessage
      items gain `moderation: { moderated, display } | null`, `item/completed` an optional `contentTokenCount`, `Thread`
      `attachedToThreadId`, `GetAccountResponse.userId`, `ModelListParams.modelProvider`, thread/turn settings
      `environments`, `ThreadItemsListParams.deferOutput`, `Config.client_search_provider`; a new
      `inferenceHookDenied` `CodexErrorInfo` value (parsed as a plain failure, like any unknown value); new client
      methods `modelProvider/list`, `modelProvider/config/write`, `thread/prepareApprovedPlan` and optional params
      on the gateway OAuth calls. OrgAI uses none of the additions. What a `moderated: true` agent message means for
      its text (the adapter shows the text it gets) is unverified.
    - Real 0.169.0 binary: `ORGAI_CODEX_INTEGRATION=1 ORGAI_TEST_INSTALLED_CODEX=1` runs of `codexAppServer.test.ts`
      and `codexInstalled.test.ts` (loopback fake Responses and MCP endpoints) pass, none skipped (Windows);
      `scripts/probe-codex-trust.mjs`: with the untrusted override every scenario keeps a folder's config, hooks and
      MCP servers disabled (also the dotted-path form, scenario H); only the no-override danger-full-access case loads them
      (the case the override exists for).
    - Live behaviour with a model is unverified, as for 0.167.0.
  - Move to 0.167.0 (Dependabot PR #53, owner decision, 2026-11-12). `CODEX_PINNED_VERSION` / `CODEX_SUPPORTED_RANGE`
    are now 0.167.0 / 0.167.x (`codexBinary.ts`); 0.166.x is refused like any other untested version, except through
    `ORGAI_CODEX_PATH` (a warning). How it was checked, all token-free (no login, no model call):
    - `codex app-server generate-ts --experimental` of 0.166.0 and 0.167.0 diffed: no file the adapter relies on changed
      (thread/turn start and resume params including `TurnStartParams.effort`, item and turn notifications, approval
      request params, rate-limit snapshots, account shapes, `SandboxPolicy`). Added in 0.167.0: the `humanCommand`
      `CommandExecutionApprovalKind`, `InitializeCapabilities.requiredHumanApproval` (opt-in, experimental; OrgAI does
      not send it), `thread/guardianReview` (request) and `thread/section/changed` (notification), a `fileId` form of
      audio input (`UserInput`, `ContentItem`), `ThreadSampleParams.interruptOnCancel` and `OtelRequirements.log_sse_deltas`.
      OrgAI uses none of the additions.
    - Real 0.167.0 binary: `ORGAI_CODEX_INTEGRATION=1` tests in `codexAppServer.test.ts` (initialize, config/read of the
      overrides OrgAI builds, thread/start with dynamic tools, policy and the auto reviewer) and
      `ORGAI_TEST_INSTALLED_CODEX=1` `codexInstalled.test.ts` (loopback fake Responses and MCP endpoints) pass;
      `scripts/probe-codex-trust.mjs` still shows the whole-table `projects={...}` trust pin keeping a folder's own
      config, hooks and MCP servers disabled.
    - Release-note behaviour changes, judged from the types, binary strings and adapter code: (1) PreToolUse hooks now
      run before Guardian policy checks: OrgAI configures no Codex hooks and the trust pin keeps a folder's hooks off
      (probe: 0 hooks), so not affected. (2) Managed command checkpoints require fresh human approval: they arrive as
      `kind: "humanCommand"` command approvals; OrgAI does not opt in (`requiredHumanApproval`), and 0.167.0 binary
      strings suggest Codex then refuses such a command itself ("requires automatic review"). As a guard, codex.ts
      (`commandApprovalNeedsPerson`) puts a humanCommand, or any unknown kind, to a card after the deny gates, never
      answers it from a rule and never with `acceptForSession` (fake app-server tests in `codex.test.ts`). (3) MCP
      approval metadata now carries tool names and hints: MCP elicitations are still declined outright, so not affected.
      (4) Deferred tool world state on by default: it changes how tool_search-deferred namespaces are described to the
      model; OrgAI's dynamic tools never set `deferLoading`, so their exposure is unchanged; whether MCP tools are
      deferred differently is model-facing and unverified. (5) Centralised TOML config parsing: every `-c` override
      OrgAI builds is accepted by the real 0.167.0 (integration tests above), and the whole-table trust pin still parses
      and holds (probe); the dotted `projects."<p>".trust_level` form, which 0.166.0 ignored, was not re-checked.
    - Live behaviour with a model (turn event order, approvals in a real turn, managed policies) is unverified.
  - `codex app-server` speaks JSON-RPC over stdio, one object per line. The `jsonrpc` field is not needed. The
    client sends `initialize` and then `initialized`. Verified offline against `generate-json-schema` /
    `generate-ts --experimental` (token-free).
  - OrgAI uses its own `CODEX_HOME` at `<data>/codex`, so the user's `~/.codex` config and MCP servers never load.
    Config goes in as `-c key=value` TOML overrides. An API key travels only in the environment
    (`model_providers.orgai.env_key`), never in argv. Verified by unit tests (`codexProtocol.test.ts`).
  - Concurrent Codex runs share that one `CODEX_HOME` at `<data>/codex` (`src/main/connections/service.ts`), each
    with its own app-server. Two app-servers that START at the same moment in one home race on Codex's sqlite state:
    one exits during `initialize` with "failed to initialize sqlite state runtime" (lab stub campaign, codex 0.166.0 and
    0.167.0, 2026-11-10: app-style concurrent starts, typically the run's root and the run-title `complete()`). So every
    app-server start goes through a process-wide start lock (`withCodexStartLock` in `codexAppServer.ts`), keyed by the
    resolved `CODEX_HOME` the server runs with (one shared key when none is set), FIFO, starts in other homes never wait.
    The adapter (`lockedStart` in `codex.ts`: session root, MCP restarts, bridged report sessions, `complete()`) holds it
    around the whole `start()` (version check, catalog step, spawn, `initialize`) and passes `startLockHeld`;
    `CodexAppServer.start` otherwise takes it itself from the spawn until `initialize` settles (the connection
    service's login, account and model starts). A hold ends when the start settles, the server's `exited` resolves
    (closing it frees the lock), the caller's abort signal fires (`complete()`, waiting or holding) or after
    `CODEX_START_LOCK_MAX_HOLD_MS` (60 s; `initialize` itself times out at 30 s). A real start (version check, spawn,
    `initialize`, one `config/read`) took about 0.2 s in the token-free live tests (`ORGAI_CODEX_INTEGRATION=1`), so
    parallel report spawns in one home now start about 0.2 s apart. The lock is unit-tested (FIFO, other homes in
    parallel, release after a failed and a hung start, abort while waiting and holding; adapter windows do not overlap
    in one home). Whether runs still race on auth refresh or the session database after the start is unverified, and
    the lock's effect on the stub campaign was not re-measured by its author.
  - `CodexAppServer.start` creates `CODEX_HOME` (mode 0o700) before spawning (issue #8). Verified token-free by
    fake-server unit tests; that codex 0.166.0 exits 1 on a missing dir was verified by the user. Exit errors
    (`codexExitMessage`) carry a redacted stderr tail (last 10 lines, 2,000 chars; exact env values redacted plus
    `maskKeyLike`). Still unverified: whether a LiteLLM proxy serves `/v1/responses` for GPT models.
  - Harness tools are `dynamicTools` on `thread/start`, answered through `item/tool/call`. `update_plan` collides
    with a built-in Codex tool, so it is exposed as `orgai_update_plan`. Subagents are threads started by the
    harness's own `spawn_report` tool (renamed from `spawn_agent` on 2026-11-08, with `message_agent` / `list_team`; the old
    names stay accepted through `canonicalNetworkTool` for threads saved before). **Codex's built-in multi-agent tools:** with
    the old names, `gpt-6-luna` managers called Codex's native `subAgentActivity` tools instead of the harness spawn even with
    `features.multi_agent(_v2)=false` (lab hierarchy trials: 7 of 8; `scripts/probe-codex-native-agents.mjs`, 2026-11-08,
    manager layer only, features off: old names 8/10 runs native, 2/10 harness spawns; new names 0/10 native, 10/10 spawned both
    reports). OrgAI now launches with those features off, interrupts and corrects any native item (one strike per turn, third
    strike fails the agent; `--strict-delegation` fails the run) and refuses tool calls and approvals from threads it did not start. Unverified: the wire shapes come from the schema, and `scripts/smoke-codex.mjs`
    (spends tokens, consent required) has not been run.
  - **Native multi-agent tools off through the model catalog** (`codexNativeCatalog.ts`, 2026-11-10). Codex's catalog
    (`codex debug models`) marks most models `multi_agent_version: "v2"`; for those Codex offers `spawn_agent`,
    `send_message`, `followup_task`, `wait_agent`, `list_agents` plus a `<multi_agent_role>` and a `<multi_agent_mode>`
    developer message ("Do not spawn sub-agents unless the user ... explicitly ask[s] ..."), which leads applied to
    `spawn_report` (benchmark: 5 of 7 runs that required reports ended `delegation-incomplete`). `features.multi_agent(_v2)=false`
    does not remove them for v2 models. The adapter now runs the same binary's `debug models` (adapter env, the provider
    `-c` lines only, 4 s timeout) once per key, sets every `multi_agent_version` string other than "v1" to "v1" (every
    other field kept), writes `<CODEX_HOME>/orgai-model-catalog-<key>.json` (OrgAI's Codex home only; no `CODEX_HOME`, no
    override) and adds `model_catalog_json="<file>"` through `CodexAppServerOptions.prepareConfig` (after the version
    check, before the spawn). Key: binary realpath + size + mtime, the provider lines and Codex's own
    `models_cache.json` (size, mtime); a file older than 6 h is regenerated, other keys' files older than a day are deleted.
    Covers the run's app-server, the MCP restart (same `createServer`) and `complete()`. Checked at a local Responses stub
    (no tokens), codex 0.166.0 (the bundled one, through the real adapter launch path) and 0.167.0 app-servers, 2026-11-10: with the override the request has no native tool
    definition, no `<multi_agent_*>` message and no rule sentence, still offers `spawn_report` / `message_agent` /
    `list_team`, and is otherwise identical (same reasoning effort, same base instructions, same tools; the catalog file
    differs from `debug models` only in that field). "v1" and `null` behaved the same in every probe; "v1" was chosen
    because Codex's own catalog ships it. Both are re-enabled by `features.multi_agent_v2=true`, so OrgAI keeps passing
    `=false`. Cost: first launch 18-115 ms for the dump and write, a cached launch about 0.03 ms (stats only).
    **Side effect found and avoided:** setting `model_catalog_json` at all (even to the unmodified catalog) gives a model id
    the catalog does not know (a proxy's own ids) a fallback base prompt with an extra ~3.8 KB "Planning" / `update_plan`
    section. So the override is skipped (status `skipped`, one info line) when a role model or a tier-mapped model of the
    run is not in the catalog; such ids get no native tools anyway with `features.multi_agent=false` (verified at the
    stub). Fails open: a missing binary, a timeout, a non-zero exit, output that is not a catalog, a failed write or no
    `CODEX_HOME` launch exactly as before, with one run warning; the role prompt then keeps one sentence on the
    spawn_report note (`NATIVE_RULE_NOTE`: this project explicitly asks for delegation through spawn_report; Codex's rule
    concerns its built-in tools), as does the strike notice. With the override in effect that sentence is left out.
    Unverified: other Codex versions (a renamed field yields "unchanged": no override, the sentence stays), a real model
    run, a ChatGPT login (whether `debug models` without `--bundled` returns the same refreshed catalog the app-server uses;
    it was only run without a login, where it printed the bundled catalog, and with an API-key provider, where it made no
    request to the provider), and a model switched mid-run (`switchModel`) to an id the catalog does not know.
    Hardening (2026-11-10, second round): (1) when the app-server fails to start with the override (exits or fails the
    handshake), the session and `complete()` relaunch without it, drop the override for the rest of the session (the
    prompt keeps the fallback sentence) and log one warning; a failure without the override, or after the fallback,
    fails as before (live at the stub with a catalog the real 0.166.0 app-server refuses: "failed to parse
    model_catalog_json ... missing field", relaunched, request sent). Third round (2026-11-10, start race): the old rule
    rejected the catalog process-wide AND deleted the file on ANY start failure, so a sqlite start race (above) cost every
    later run the override and broke the other app-server already launched with the file ("failed to load
    configuration: No such file or directory" on its `thread/start`; stub: 0.167.0 lost the override in 14 of 15 runs,
    7 failed). Now `catalogStartFailure(text)` (`codexNativeCatalog.ts`, pure, on the error message plus stderr tail)
    decides: 'transient' (`failed to initialize sqlite state`, plus SQLite's `database is locked` / `SQLITE_BUSY`,
    those two unverified for Codex) restarts once more WITH the override; 'catalog' (`model_catalog_json`, `failed to
    load|parse config(uration)`) or 'other' (anything else) restarts without it. The catalog is rejected for the process
    (`rejectNativeCatalog`) only when the start without it succeeded and the last failure with it was 'catalog';
    otherwise the next session offers it again. `rejectNativeCatalog` never deletes the file (another app-server may read
    it); a new process validates it again and the stale sweep removes it later. One warning per session names the case
    (started again with it / without it for this session / not used again until OrgAI restarts). All unit-tested only
    (`codex.test.ts`, `codexNativeCatalog.test.ts`); the matcher strings come from the stub notes above. (2) A cached file is reused only after it parses to the shape the transform writes (an
    object with a non-empty `models` array of objects, no `multi_agent_version` other than "v1"), checked once per process
    (about 1.5 ms for the 0.75 MB catalog; later launches about 0.05 ms, stats only); a truncated or edited file is
    regenerated. (3) The file is written only when `CODEX_HOME` resolves (realpath, case-insensitive on Windows) to the
    home OrgAI assigns, `codexHomeDir(dataDir)`, passed as `CodexAdapterOptions.codexHome` from `host/bootstrap.ts`; an
    inherited or foreign `CODEX_HOME`, or an adapter built without `codexHome`, gets no override (one warning).
  - A bridged report's result never restarts a held run (2026-11-10): a child the harness stopped (`BridgeSpawnResult.stopped`,
    RunManager stops bridged reports before the session's own interrupt) and any bridged result that lands while the
    continuation is held are shown as a harness row at once and delivered with the user's next message (the orchestrator's
    in front of the user's text, a report lead's to its own thread), like the Claude adapter's held notices. Unit-tested
    (`codexBridge.test.ts`).
  - `codexInstalled.test.ts` uses the pinned 0.179.0 binary and a loopback Responses fixture. After a cold
    app-server restart it verifies that the original dynamic function, user input and reply reach the next request
    even though the resume response omits turns. The isolated fixture checks that only the approved function
    appears on the wire, its JSON text result reaches the next request and the ephemeral thread refuses resume.
  - The ChatGPT login (`account/login/start` with `chatgpt` / `chatgptDeviceCode`), `model/list` and
    `account/rateLimits/read` are unverified (schema-derived). The device-code `expiresAt` field is a guess and
    is optional.
  - The idle Codex plan-usage probe (`probeCodexUsage`: boot, idle, usage:refresh) runs only while the openai
    connection is in use (`connectionInUse` in `src/shared/defaults.ts`: the default connection or a project on it),
    and never spawns the app-server otherwise; live Codex runs still report their own usage. Unit-tested.
- LiteLLM: `/v1/models` and `/model/info` discovery is unverified against a live proxy. The Claude adapter reaches
  LiteLLM through `ANTHROPIC_BASE_URL` + `ANTHROPIC_AUTH_TOKEN` and maps tiers through
  `ANTHROPIC_DEFAULT_{FABLE,OPUS,SONNET,HAIKU}_MODEL`. The Codex adapter reaches it with an `orgai` model provider at
  `<base>/v1`. Both routes are unverified at runtime: `scripts/smoke-litellm.mjs` is free without `--yes` and spends
  tokens with it.
  - Key spend: `ConnectionService.probeLiteLLMUsage` reads `GET {base}/key/info` (the key only as Bearer/x-api-key,
    no `key` param, `redirect: 'error'`, 10 s) through `litellm.ts` `parseKeyInfo` into `UsageStatus.spend`
    (`connection: 'litellm'`, `authMode: 'apiKey'`, no provider). Gated on enabled + base URL + stored key + in use
    (`connectionInUse`: the default connection or a project on litellm); any failure
    (500 without the proxy DB, 403, junk) is null. It is a keyed `UsageMonitor` extra probe ('litellm', boot / idle /
    usage:refresh), and index.ts re-reads it 15 s after a LiteLLM run ends (`RunSummary.connection`). Only the key's own
    budget is read, never a team budget. The renderer must keep the latest usage report per `connection`.
    - Spend by period (2026-11-04): `fetchLiteLLMSpend` (litellm.ts) reads /key/info (now also `info.total_spend` ->
      `UsageSpend.totalUsd`), then `GET /user/daily/activity/aggregated?start_date&end_date&api_key=<sha256 hex of the
      raw key>` (404 / 405: the paginated `/user/daily/activity`, one page only) and sums UTC calendar periods
      (`periodBounds` / `spendPeriods`: day of `updatedAt`, ISO week from Monday 00:00 UTC, calendar month; never
      rolling) into `UsageSpend.periods`; `parseDailyActivity` prefers `breakdown.api_keys[<hash>]`, counts 0 when
      only other hashes are listed, falls back to `metrics.spend`, keeps the first row per date and at most 400. A
      daily failure never nulls the probe: it sets one of `SPEND_PERIOD_NOTES` (types.ts; `noUser` 403, `unsupported`
      404 / 405 on both or `has_more`, `failed` anything else, a non-finite sum included). The hash is the proxy's
      stored key id and LiteLLM's user_api_key_auth accepts it as a credential (reviewer, read from source): it goes
      only to the proxy that gets the raw key in the same request's headers, is never logged and never enters the
      UsageStatus (tested). Routes, shapes and the hash filter come from LiteLLM v1.108.0 source; unit-tested with
      fixtures only, nothing verified live. Worst case the probe takes 3 x 10 s (three sequential calls).
  - Run cost: `/model/info` `model_info.{input,output}_cost_per_token`, `cache_read_input_token_cost` and
    `cache_creation_input_token_cost` become `ProviderModel.price` (+ `upstream` = litellm_params.model) in models.json;
    `runConnection` passes them as `RunConnection.pricing` (`pricing.ts` `pricingFromCatalog`, `priceFor` matches
    exact, normalized, then version-suffix-only). Claude prices each message from it (falls back to the CLI's rates for
    an unpriced model; `run.cost` = sum of agent costs) and Codex prices thread totals (`openAiMix`: input includes
    cached). These adapter estimates now only feed the legacy `AgentInstance.costUsd` / `run.cost`: RunManager
    re-prices every agent (see Usage and pricing above), and an unpriced model is unknown, not 0. The `/key/info` shape and the price fields are unverified against a live proxy
    (source-read only), as is which model name the proxy reports on messages and whether a resumed Codex thread's
    token totals include the earlier run. Prices appear only after the next discovery (connect or models refresh).
- MCP:
  - Claude runs set `strictMcpConfig`, so only the project's enabled servers plus run-scoped installs load (this
    also stops plugin-declared MCP servers).
  - Mid-run installs (2026-11-02): `request_mcp_install`'s result follows the adapter hook's `McpAttachResult`
    (`harnessTools.ts`: `{ prefix, availability: 'now' | 'after-idle', tools? }`). 'now' (mock) says "Its tools are
    available now as mcp__<name>__<tool>..." (tool names `datum`-quoted, at most 20); 'after-idle' (Claude, Codex) says
    they become callable only after the current turn ends and the harness will message the orchestrator once they are
    attached. Both add that calls may still ask the user for permission under the project's permission mode (nothing is
    auto-allowed on approval) and name the roles when the card restricts `roles`. Claude: `addMcpServer` calls
    `Query.setMcpServers` at once (errors surface immediately), reads tool names from `mcpServerStatus` (up to 5 s),
    and because whitelists are fixed per query (smoke facts below) re-creates the query with `resume` and agent
    definitions rebuilt from the live `ctx.mcpServers()` once the root is idle and no report, background task or card
    is open (`mcpRestartBlocker`), then sends `mcpAttachedNotice` through `notifyOrchestrator`. Codex restarts its
    app-server at idle (unchanged, now reported 'after-idle'). Verified by unit tests (fake `query()`) and the mock
    (`[mock:mcp-midrun]`, `mcpMidrun.test.ts`); the resume restart itself has never run live.
  - Claude restart details after the review fixes (7cc7e3b, 5ee83e5; each unit-tested in claude.test.ts with a fake
    `query()`, none run live):
    - Turn end (H1): a successful turn end with a restart pending and no blocker is withheld from the
      ContinuationDriver (`onTurnEnded`), so no plan nudge starves the restart; the attach notice wakes the
      orchestrator. If the restart is blocked, has no budget, fails while building options or throws, `releaseTurnEnd`
      hands the held turn end to the driver, so the run never stalls.
    - Notice (M1): server tool names are untrusted; only `^[A-Za-z0-9_-]{1,64}$` names are kept (`safeMcpToolNames`),
      at most `MCP_NOTICE_TOOL_CAP` 20 per server plus ", and N more", and server, tool and role names go through
      `datum()`. The could-not-attach notice quotes names and reason through `datum()` too.
    - Budget (M2): a restarted query gets `maxBudgetUsd` minus the run's cost so far; with less than
      `MCP_RESTART_MIN_BUDGET_USD` 0.01 left there is no restart (N7), a run warning, and the orchestrator is
      told the server comes with the next run. Whether the SDK counts the earlier cost against `maxBudgetUsd` on a
      resumed query is unverified.
    - Background tasks (M5): non-subagent tasks from `task_started` (ambient and `skip_transcript` ones excluded) are
      tracked until `task_notification` or `task_updated` completed / failed / killed; they block the restart
      (`McpRestartState.backgroundTasks`, blocker 'background tasks are still running') and the last one to end
      re-schedules it. Field shapes from the 0.3.312 typings only.
    - Failed starts (M4): the failure count resets at a restarted query's init. Failures before init: the 1st resumes
      again with the same servers, the 2nd resumes without the new servers (`droppedMcp`, the orchestrator is told), the
      3rd or no budget ends the run `paused` (never error; a throw from `buildOptions` inside `recoverRestart` counts as
      one more failed start, M2) with `pausedUntil` `MCP_RESTART_PAUSE_MS` (5 min) ahead, a
      `pauseReason`, `autoResume: !(held || capTripped)` (N1: an interrupted run waits for the user; RunManager schedules no resume for `autoResume: false`, runManager.test.ts; it gets no
      `pausedUntil`), an error log line and a harness transcript row. A user message that never reached a query that
      sent init (`undeliveredUserMessages`: in `preInit` or unread, harness messages excluded) also makes it
      `autoResume: false`, and the pauseReason adds "Your last message was not delivered; send it again to continue."
      (M1: never replayed, so it cannot arrive twice and RESUME_TEXT never replaces it; a peer message in `preInit` is
      dropped silently). The attach-notice fallback's error log line goes through `redactSecrets` (L3). Each new query gets a fresh input stream; after a
      failed start `replayInput` fills it with every message pushed before the dead query's init (`preInit`, cleared at
      init) plus any unread ones, each once, leaving out notices flagged `restart` because the next query sends them
      again (N2).
    - Pending list (L1): servers leave `pendingMcp` synchronously when the restart starts; their tool names travel with
      it as the notice's fallback.
    - Held runs (L7): before a restarted query starts, a run held by an interrupt or the window cap drops its queued
      plan nudges; other queued harness notices, and an attach or could-not-attach notice arriving while held, are
      delivered with the user's next message.
    - Second review (2026-11-02; N1 and N2 above, all unit-tested only, none run live): a rejected `announceAttached`
      logs a warning, sends a fallback notice with the known tool names (`mcpAttachedNotice` with `roles` undefined
      reads "Only roles the org chart grants it may call it.") and always calls `releaseTurnEnd` (N4). `restartBudget`
      returns null (no restart, the no-budget path) when less than `MCP_RESTART_MIN_BUDGET_USD` is left, so a
      restarted query never gets more than what is left (N7). The request_mcp_install result lists tool names through
      harnessTools.ts `safeMcpToolNames` (twin of claude.ts's, same `^[A-Za-z0-9_-]{1,64}$` rule, keep them in sync)
      with `datum(t, 64)` (N5, harnessTools.test.ts). Third check fixes M1, M2, L3 (6327506, unit-tested
      only, none run live). Open: N3, N6, N8 and the third check's L1, L2, L4 (ARCHITECTURE.md Risks).
  - Per-role MCP grants (`mcpGrants.ts` `mcpCallDenial`): the Claude PreToolUse hook (and the mock) checks every
    `mcp__<server>__<tool>` call against `mcpServersForRole` over the live server list (run-scoped installs and the
    card's `roles` included), root included, before any allow path; unknown callers and unknown or disabled servers
    are denied with a reason naming the role and server. It also enforces `mcp__orgai__*` audiences. The caller's role
    comes from one `callerRole` helper shared with the Skill gate: the hook's `agent_type` first, then the role
    recorded for the agent id (L5; this changed the Skill gate's order). The live list is read only for `mcp__` and
    the resource tools, in try/catch, and an unreadable list denies the call (L2). Resource tools (L3,
    `MCP_RESOURCE_TOOLS`: ListMcpResourcesTool, ReadMcpResourceTool, ReadMcpResourceDirTool; names from the 0.3.312
    typings, unverified live): a named `server` goes through the same per-role check (`orgai` allowed), a read without
    a server is denied, and a list without a server is allowed only when the role is granted every enabled server.
    This is the only grant boundary on Claude: `AgentDefinition.mcpServers` does not restrict a subagent (smoke,
    below). Codex limits what each thread is sent (see "Codex MCP scope and approvals"); native MCP calls there are not
    re-checked at call time (review M6 stays open for that). Unit-tested (claude.test.ts, mcpGrants.test.ts); the mock has the resource-tool gate too (mock.test.ts).
  - Agent-installed servers and server-level rules (M3): "installed this run" is every server an agent asked for
    through `addMcpServer` plus every live server with source 'agent' absent at run start (`agentInstalledServers`).
    For those, server-level rules are skipped in the hook's rule-allow path and dropped from `options.allowedTools` on
    every options build (`withoutServerRules`); exact single-tool rules still apply. The mock does the same (its only
    other parity with these fixes is L3; it attaches at once, so it has no restart). NOT covered: `mcp__<server>` allow
    rules the CLI loads itself from `<project>/.claude/settings.json`, and server-level session rules the CLI adds
    from an "always allow" suggestion. The mock filters its own session rules too (`sessionRules` in its ask path), so
    mock tests are stricter than Claude here. Unit-tested (claude.test.ts, mcpGrants.test.ts, mock.test.ts).
  - Server-level permission rules (`ruleMatch.ts` `mcpServerOfRule`, `matchingRule`): `mcp__<server>` and
    `mcp__<server>__*` match every tool with the exact prefix `mcp__<server>__` (a server name with `__` inside is not
    a server rule); `mcp__*`, other wildcards, `mcp__orgai` and `mcp__orgai__*` are refused by `isValidRule` and
    `isUnsafeAllowRule`. `permissionRules.ts` `ruleLabel` reads both forms as "All tools of <server>" (the rules card
    still shows raw strings). Unit-tested.
  - Host changes (2026-11-19): desktop saves (mcp:*, skills:*, role grants and roles in projects:save) and other
    sessions' approved cards reach live team work runs of the project through `RunManager.applyProjectChange` and
    `RuntimeSession.hostConfigChanged` (core-runtime.md "Host changes in a live run"); the CLI / TUI / exec host still
    applies them from the next run, except a save typed in the terminal's own orgai process (TUI /mcp, /skills,
    /team; 2026-11-23), which reaches the live team runs that process hosts.
  - Skills mid-run (corrects an older note that said there was no path): an approved propose_skills (and, through
    `hostConfigChanged`, a skill change the user saves in OrgAI) reaches a live work run. RunManager recomputes
    `active.skills` (`ctx.skills()`); Claude's Skill gate reads the live grants at every call (ungrant / removal at
    once), and a skill the run plugin lacks or whose files changed (`pluginStale`) makes a config restart due: the
    restart builds a fresh plugin from `ctx.skills()`, the root's "Skills available to you" and each role's Skill tool
    come from it (`buildAgents` reads the live ctx and the new plugin), and the old plugin is removed after the new
    query's init. Codex answers 'now': list_skills / load_skill exist on every non-native work run and read
    `ctx.skills()` at call time, so a thread started before the change can list and load the new skill
    (codexConfigHost.test.ts lists it from the pre-change root thread). Checked with fake `query()` / fake app-server
    tests only (claudeConfigChange.test.ts, codexConfigHost.test.ts); unverified live. `Query.reloadSkills()` /
    `reloadPlugins` exist in the 0.3.312 typings and are unused and untested.
  - Config restart at the first safe boundary (2026-11-19, Adapter Engineer; fake `query()` regressions in
    `claudeConfigRestart.test.ts`, each failing before its fix; none run live):
    - A turn the CLI starts on its own (a report hand-back) showed the root as 'idle' until its first assistant message,
      so a restart check landing between that turn's init and its first message closed the old query's input mid-turn
      (and force-closed it after 15 s). `McpRestartState.rootIdle` now also requires no root turn in flight
      (`turnInFlight`, set at init).
    - New blocker `handingBack`: a background report ended while the root was idle and the CLI has not started the
      hand-back turn (`backgroundHandBackPending`, bounded by `BACKGROUND_HANDBACK_WAIT_MS` 30 s); closing the input
      then could lose the hand-back. The scheduled check re-arms while only that wait holds it.
    - A report reaching done / error while the root is idle schedules a restart check (`reportSettled`): before, only a
      root turn end or a background task end did, so a hand-back that never came left the change waiting forever.
    - A root turn end with a restart due but blocked is counted; at `RESTART_WAIT_WARN_TURNS` (3), then every 5 more, a
      run warning names the blocker ("has waited N turns for the session to restart (reports are still running)").
      Codex logs the same after 3 root turn ends while other turns keep its restart from starting
      (`CODEX_RESTART_WAIT_WARN_TURNS`, codexConfigHost.test.ts).
    - The config notice now ends with "Reports you spawn from now on get the new configuration." (a restart only
      happens with no report running, so every report after it gets the new definitions). A finished report resumed
      with SendMessage after the restart: which definition it runs on is unverified.
    - Ruled out by reading and existing tests: `buildOptions` reads the live ctx for every restart (agent definitions,
      root prompt and `Options.agent` through the live root, `mcpServers` / strictMcpConfig from the live resolved list,
      allowedTools rebuilt, plugin from the restart); pending changes landing during a build stay pending (configGen);
      `pendingMode` re-schedules when the mode change ends; a held run delivers the notice with the user's next message.
  - Codex restart notice while held (2026-11-19, codexConfigHost.test.ts, fails before the fix): an MCP or roster restart
    that completed after the user's interrupt (the interrupted turn's completion triggers it) sent its harness message
    and so started a root turn against the interrupt. It now waits in `heldBridged` for the user's next message.
  - `hostConfigChanged(change)` (RuntimeSession member the Runtime Lead adds; public on ClaudeSession, CodexSession and
    MockSession): the host's entry point for a change the user saved in OrgAI (or approved in another session), called
    after RunManager moved ctx exactly as for configChanged. Same application as configChanged, plus one harness notice
    that starts with `HOST_CHANGE_LEAD` (hostConfigNotice.ts) and never starts a turn of its own. Claude never pushes
    it to the input on its own, mid-turn or idle: it waits in `hostNotices` and rides on the next message to the
    orchestrator (the user's, or a harness message the run itself causes such as a report hand-back or plan nudge), so
    the orchestrator learns of the change only then, although the gates follow it at once. Codex steers it into a
    running root turn (`turn/steer`, never turn/start), else it waits the same way. A held run keeps it for the user's
    next message. When a restart is needed the restart notice carries it (one notice): a restart for the user's change
    alone still happens at once at idle, but its notice waits the same way (Claude also hands the deferred turn end to
    the continuation driver); a restart that also carries this run's own approved change is delivered as before and
    says "This notice also covers changes approved in this run." Rejects (the change applies from the next run) for a
    setup-like or ending session (Claude also before its first query exists, and for `roles` without liveRoster, as
    configChanged); never for a run that is merely idle. Mock: 'now', recorded in
    `configChanges` with `host: true` and in `hostNotices` with its delivery ('inline' | 'held' | 'next-message').
    Checked by claudeConfigRestart.test.ts, codexConfigHost.test.ts, mockConfigChange.test.ts; unverified live, and
    the RunManager caller is `applyProjectChange` (runManagerHostChange.test.ts, fake session).
  - Host change review fixes (2026-11-19, Adapter Engineer; each a fake `query()` / fake app-server regression that
    fails before its fix; none run live). The rule: a change the user saves never starts a turn or spends by itself.
    - Claude, restart that cannot start: when the restart carried only the user's change (`restartHostOnly`: config
      host and not tool), no turn end was deferred and no harness or user message is unread, `endPausedAfterRestart`
      ends paused with `autoResume: false`, no `pausedUntil`, and the reason "...after the change you made in OrgAI.
      Your change could not be applied to this session; the run waits for your next message." (before: a 5-minute
      auto-resume into RESUME_TEXT). A restart that also carries the run's own change keeps the auto-resume. The
      fallback query (second failure) now keeps the change's origin even without roles, so its "could not be applied"
      notice for a host-only change waits instead of starting a turn, and says "the user made in OrgAI".
    - Claude, in-line notices (third round, replaces the take-back of the second): the installed SDK settles it.
      `Query.streamInput` (sdk.mjs, 0.3.312) loops `for await` over the prompt and writes each message to the CLI's
      stdin as soon as it is pushed (after the initialize handshake), so a pushed message never waits in OrgAI's queue
      and cannot be taken back; a notice pushed mid-turn that the turn's last tool round missed became the CLI's next
      turn. So a host-only notice is never pushed on its own: it always waits in `hostNotices` (held: `heldNotices`).
      `reclaimHostNotices`, the `host` tag and `PushStream.take` are gone. Test: the fake CLI reads eagerly as the SDK
      does; a host change mid-turn puts nothing on the input, the turn ends, and the notice arrives with the user's next
      message exactly once (also after an interrupt). Remaining limit: the orchestrator does not hear of a change in the
      turn it is in. `interrupt()`'s `dropHeldHarnessMessages` only reaches messages the SDK has not read yet (before a
      query's initialize handshake); others are with the CLI.
    - Claude, restart bookkeeping (third round): `startRestartedQuery` sets the root idle unless a message waits for the
      new query (a hand-back turn the CLI ran on the closing query left it working while its result was skipped, so
      `restartState().rootIdle` stayed false and no later restart came; test restarts again afterwards). Notices a
      restart leaves waiting before the new query's init (`restartNotes`: host-only restart and fallback notices, held
      restart notices, restart notices an interrupt moved out) are dropped when that query dies before init
      (`dropFailedRestartNotes`), also from a message that carried them (`noteCarriers` rebuilds it without them before
      the replay), so a retry says "in effect" once and a fallback's "could not be attached" is never preceded by an
      "in effect" for the same change. `dropHeldHarnessMessages` removes the messages it moves out from `preInit`, so a
      dead query's replay does not move them to `heldNotices` a second time. The transcript keeps one "Configuration
      change in effect" row per attempt.
    - Claude, trailing init / empty result (sdk-facts check 12): while `nextQuery` is set (the old query's input is
      closed for a restart) init and result do no turn bookkeeping (no turnInFlight, no turn end, no continuation),
      and `startRestartedQuery` clears turnInFlight and interruptPending. A real hand-back turn that the CLI starts on
      the closing query is therefore not reported either (handingBack makes that rare).
    - Claude: a background report's SubagentStop while the root is idle starts the hand-back wait
      (`backgroundHandBackSince`) at once, not only at its task_notification.
    - Codex, in-line notices: steered only (`steerRootWithHostNotice`, in the root thread's FIFO); no running root turn
      or a refused steer leaves the notice in hostNotes (or held) for the next message, never turn/start. Checked
      against the Claude finding by reading codex.ts (third round): OrgAI never sends turn/start for a host notice; the
      steer names `expectedTurnId`, so a turn that already ended refuses it and the notice waits. A steer the app-server
      accepts just before the turn completes is input to that turn: whether Codex then samples once more inside it
      (spending a little) or could drop it is decided inside the native app-server and is unverified (no source in
      the installed package). Redaction (fourth round): every Codex run log line is redacted in `CodexSession.log`
      (`redact`: connection key, gateway path, MCP secret slot values, key-like tokens), so the root thread resume at
      run start, the restart's thread resumes, harness and report delivery failures, app-server errors and turn
      failures are all covered; `fail()` redacts its text before it becomes the root's activity and the run's error, a
      failed turn's error text is redacted in the root's and a report's activity and in the failure report to its
      parent, and a bridged report's error text too. Not redacted: a harness tool's own error returned to the model
      (`<tool> failed: ...`). Tests: codexConfigHost.test.ts "item 2" (resume at run start, turn failure), failing before.
    - Codex, restart that throws: when only the user's change asked for it the run ends `paused` with
      `autoResume: false` and one run warning (before: `fail`, an errored run). The run's own change still fails it.
      Restart error texts and the "could not list" warning are redacted (connection key, gateway path, MCP secret
      slot values, key-like tokens).
    - Codex MCP removals (and ungrants) wait for the restart at idle: Codex reads MCP servers at app-server start, so a
      removed server's tools stay callable until then. Codex's 'now' notice (skills, roster) therefore never says
      removed MCP tools are refused at once ("skills and roles taken away are refused at once"); the MCP part is told by
      the restart notice.
    - Codex, why a removed server cannot be refused before the restart (fourth round, checked against
      `codex app-server generate-ts --experimental` of the installed 0.167.0): OrgAI sees no native MCP tool call before
      it runs. The server-to-client requests are command / file / permissions approvals, `item/tool/call` (OrgAI's own
      dynamic tools only), `item/tool/requestUserInput`, `mcpServer/elicitation/request` (started by the MCP server
      itself, not a gate before a call), auth refresh, attestation and current time; `item/started` for an
      `mcpToolCall` is a notification with no answer; `thread/start` takes `config` overrides only at thread start, and
      `thread/settings/update` / `turn/start` have no MCP or tool fields. So no gate is faked. Instead, when an MCP
      change removes or turns off a server the running app-server has (`launchedMcp`: enabled and not skipped at
      launch), Codex logs a warning "MCP server X was removed or turned off, but stays reachable to every agent of this
      run until Codex restarts when the agents are idle: Codex runs MCP tools itself and gives OrgAI no point to refuse
      a call before it runs", and for the user's change sends the orchestrator `hostChangeNotice({ reachableUntilRestart })`
      ("Do not call their tools. They stay reachable until Codex restarts when the agents are idle: OrgAI cannot refuse
      a call to them before then."), steered into a running root turn or waiting for the next message, never
      turn/start. Every such notice is kept with the servers it names (`reachableNotes`). After a restart, unsent ones are
      taken back; a server the new app-server was still launched with (the removal landed after the restart read the
      server list) is still reachable, so the unsent notices naming it are merged into one fresh notice, one more restart
      is due, and the restart's own notice does not claim removed tools are gone. A notice already steered into a turn
      cannot be taken back. A failed bridged report's text is redacted before any log, row or delivery.
      The answer stays 'after-idle' (the status line's "once the agents are idle" is true; the log carries the detail;
      no ConfigChangeResult field, main's decision). Codex scopes a thread's MCP servers to its role when the thread starts
      or resumes (below), so an ungrant reaches new reports at once and a running thread at the next restart. Tests: codexConfigHost.test.ts "item 4" (mid-turn steer, idle
      take-back, the run's own removal logs only). Unverified live.
    - Open (not started, main's decision): the 0.167.0 typings also list Codex hooks (`HookEventName` includes
      `preToolUse` and `permissionRequest`; `ConfiguredHookHandler` has a `mcp_tool` handler type that calls a tool of
      an MCP server; `hooks/list`; `HookSource` includes `sessionFlags`; `HookTrustStatus` untrusted / trusted /
      managed / modified). A preToolUse hook calling an OrgAI MCP tool might gate native MCP calls (and per-role
      grants), but the typings hold no hook output / deny contract, nor whether preToolUse fires for MCP calls, nor
      whether a hook from `-c` overrides runs without trust. All unverified; it would be a new mechanism.
    - Notice text: a host 'now' notice names a server whose definition did not change as "was already attached; which
      roles may use it changed" (an ungrant said "is attached now"); role lists per server and per skill and the
      removed-server list are capped at MCP_NOTICE_TOOL_CAP with "and N more".
    - Claude, late attach notice of a dead restarted query (fourth round): `announceAttached` waits on the new query's
      mcpServerStatus (up to 5 s); when that query died before init, `this.q` still pointed at it while
      `recoverRestart` awaited the next build, so its notice landed after `dropFailedRestartNotes` and the retry added a
      second one. The run loop now marks the dead query (`deadQueries`) before dropping its notes; `sendAttachNotice`
      and the announce failure path ignore a dead query (no notice, no turn-end release: the retry, fallback or pause
      handles it). Test: claudeConfigRestart.test.ts, a status that answers after the query threw and while the retry's
      build waits; fails before.
    - Claude, pause after a host-only restart with a deferred turn end (fourth round): `endPausedAfterRestart` no longer
      auto-resumes just because a turn end was held back. For a restart that carried only the user's change, it asks
      `deferredTurnWouldNudge()` (pure `nextNudge` with the driver's inputs: plan, autoContinue, limit, held, compaction
      stop, set-plan already sent; nothing consumed) before `ending` is set; only a turn end the driver would have
      nudged for keeps the 5-minute auto-resume, otherwise the run waits for the user ("after the change you made in
      OrgAI"). Reached when the restarted query dies before its attach notice and the retry / fallback builds fail (no
      later query releases the turn end). Tests: auto-continue off and limit reached pause (fail before), an active plan
      under its limit still auto-resumes.
    - Mock answer markers for hostConfigChanged (fourth round; mock.ts `HOST_*_TOKEN`, read from the run's first
      prompt, combine with `[mock:model-switch]` so the run idles): `[mock:host-after-idle]` answers 'after-idle' (the
      notice is never in line, it waits for the next message, as after a real restart at idle); `[mock:host-slow]`
      answers after `MOCK_HOST_SLOW_MS` (LIVE_RUN_CHANGE_WAIT_MS + 1.5 s; Claude really waits up to 5 s on
      mcpServerStatus), so the host shows 'pending' then the final answer ('after-idle' with the first marker, else
      'now'), and the change is applied when it answers; `[mock:host-reject]` rejects with `MOCK_HOST_REJECT_REASON`
      ("This session does not take this change; it applies from the next run.") and applies nothing. Unit-tested in
      mockConfigChange.test.ts; no e2e uses them yet.
  - `request_mcp_install` needs exact pinned versions and the user's approval. A denial tells the agent to find
    another route. The calling agent's id reaches `McpInstallRequest.agentId`: Codex derives it from the thread, and
    Claude reads it from the PreToolUse `agent_id`. Claude matches the MCP call by a tool_use id in `extra._meta` if
    present (the key is unverified), otherwise first-in-first-out per tool name. Verified by unit and mock tests.
  - Registry search hits `https://registry.modelcontextprotocol.io/v0.1/servers`. The shape is unverified live,
    the tests use a fixture, and registry content is untrusted data.
  - `mcp:test` (`src/main/mcp/probe.ts`) runs initialize + tools/list without a run. It covers stdio and streamable
    HTTP but not legacy SSE. Verified by a stdio fixture server and fake-fetch tests. Network failures name their
    cause (`describeFetchFailure` reads undici's `error.cause`, at most 3 levels, a string cause counting as the last
    link: DNS "Could not look up <host>...", connection "Could not connect to <host> (<code>)...", certificate,
    redirect, closed socket "<host> closed the connection before answering." (UND_ERR_SOCKET, ECONNRESET, "other
    side closed"), answer timeout, else "fetch failed: <code or message>" with the detail cut at 300 chars; a
    sentence not starting with "Could not" gets the prefix "Could not reach the server: " (`reachabilityMessage`),
    never two; only the URL's host is named), initialize and tools/list are retried once on a fresh request with the
    same Mcp-Session-Id after a closed or reset socket (never a notification, never once the request signal is
    aborted), a non-Error throw (null, a string) still answers `{ ok: false }`, and the probe scrubs every declared
    secret slot plus any Authorization header value (the OAuth bearer `resolve()` injects is not in
    `secretHeaders`) from the error. A failed library or project test (not a needsAuthorization one) is logged at
    warn in main.log (`McpService.noteTestResult`): the line never carries headers or env values and names only the
    URL's host; a stdio test's `error` carries the redacted stderr tail after its first line and only that first
    line is logged. Verified by unit tests with a fake fetch only (the GitHub "fetch failed" report of 2026-11-04
    could not be reproduced: the user's stored token tested ok through the app); the log line itself has no unit
    test.
  - Secret values live only in `SecretStore` (Electron `safeStorage`, `<data>/secrets.json`). They never cross IPC
    and are redacted from probe errors. `projects:save` (`saveFromRenderer`) keeps the stored `mcpServers`/`plugins`.
  - A server with any unset `secretEnv` / `secretHeaders` slot never starts: `McpService.enabledServers` skips it and
    `skippedServers` feeds one run warning per server naming the empty slots (RunManager `prepareServers`). Unit-tested.
- MCP library and OAuth:
  - The app-wide library lives in `<data>/mcp-library.json` (`McpLibraryStore`). A project server with `libraryId` is a
    link: McpService refreshes its snapshot from the entry on every read (`withLibrary`, `list`, `enabledServers`,
    `resolve`), its secrets and tokens are the entry's, and a link whose entry is gone is kept but never passed to runs.
    Secret keys: project `mcp:<projectId>:<serverId>:{env|header|oauth}:<name>`, library `mcplib:<entryId>:...`.
    Verified by unit tests.
  - Per-project values (engagement phase 2; types.ts section "MCP per-project secrets and custom connector presets"):
    `McpLibraryEntry.perProjectSecrets: true` = each link reads its env / header secrets only from its project key
    (`secretOwnerOf` in mcp/service.ts; never the entry's values; OAuth stays the entry's), written through
    `mcp:setSecret` on the link; `McpServerInfo.secretScope`, `McpLibraryInfo.projectSecrets` and a "needs X for this
    project" run warning show empty slots. `perProjectEnv` lists non-secret env / header names a link may override
    (`envOverrides` / `headerOverrides` via `mcp:setProjectOverrides` or mcp:upsert on the link; validate.ts
    `cleanOverrides` / `perProjectEnvProblems`: unlisted names dropped, hidden characters and long values refused,
    credential-like and launch-changing names refused), merged at resolve (secrets win). User-only fields: proposals
    and installs never set or clear them; refused on connector entries. On mcpLibrary:upsert an absent field keeps
    the stored value (`perProjectSecrets: false` / `perProjectEnv: []` clear); while the flag is set the entry holds
    no env / header values of its own (turning it on deletes them, mcpLibrary:setSecret and library-session proposal
    secrets refuse them, its missingSecrets is empty). A new server id never inherits keys left under that id (the
    prefix is cleared on every removal and before every add). mcp:setSecret / mcpLibrary:setSecret inputs are rebuilt
    (`mcpSecretArgs`). Preset env / headers refuse credential-like and launch-changing names. Retarget (`sameLaunch`) clears the links'
    project values too; removing a link or its entry deletes them. `mcp:copyFromLibrary({ projectId, serverId,
    copySecrets })` replaces a link with a project-only copy (overrides baked in, grants moved, OAuth never copied,
    built servers refused). Renderer API: `window.orgai.mcpProject`; no renderer uses it yet. Not covered: a
    per-project URL or OAuth token. Unit-tested only (serviceProjectScope.test.ts, servicePresets.test.ts,
    validate.test.ts, ipc.test.ts).
  - OAuth (`src/main/mcp/oauth.ts`): RFC 9728 discovery from the 401 `WWW-Authenticate`, RFC 8414 / OIDC metadata,
    a user-entered client id first, then DCR, else `needsClientId`; PKCE S256, RFC 8707 `resource`, a one-shot
    loopback redirect on 127.0.0.1, refresh with rotation (a missing refresh_token is tolerated). DCR sends
    `application_type: 'native'`. RFC 9207: the callback's `iss` is compared exactly with the metadata `issuer` (else
    the AS URL) before the code exchange; missing `iss` is refused only when the metadata advertises
    `authorization_response_iss_parameter_supported` (`OAuthDiscovery.issuer` / `issParameterSupported`,
    `waitForCode` returns `{ code, iss? }`). No CIMD yet. Verified only with fake fetch and the real loopback in
    unit tests; no live authorization server has been used.
  - The host injects `Authorization: Bearer <access token>` into resolved headers. Unverified: that the bundled
    CLI's undocumented `oauth` block in mcpServers passes through from SDK options (not used); that GitHub's hosted
    server (`https://api.githubcopilot.com/mcp/`) accepts a token from a user's own GitHub OAuth app; how Codex's
    own MCP OAuth behaves when `bearer_token_env_var` is set.
  - Runs refresh tokens that expire within 5 minutes before they start (`prepareForRun`). A server that is still not
    authorized starts without credentials and the run logs a warning. Mid-run re-authorization is out of scope: the
    user authorizes in Settings and the next run picks it up.
  - Harness-level runs (the library MCP assistant) use the virtual project `HARNESS_PROJECT_ID` ('harness', built by
    `harnessProject()` in `mcp/assist.ts`, never stored). Only `mcp-assist` runs may use it.
  - Hardening: install-card edits are allowlisted onto the agent's spec and cannot reuse an existing id; a run-scoped
    server never reads stored secrets. OAuth bearers are injected only when `oauth.resource` matches the server URL.
    The loopback callback ignores (400) any request whose state does not match exactly. OAuth fetches never follow
    redirects and refuse private-IP literals (no DNS check). A connector preset's issuer is enforced
    (`oauth.ts` `presetIssuerFailure`): an issuer-only preset (Asana, HubSpot, Box, Zoom) refuses a sign-in whose
    discovered issuer differs (trailing slash aside) or whose authorization, token or registration endpoint is off the
    issuer's domain, before any secret is sent; a preset with endpoints (Slack 'fallback') falls back to its own
    endpoints when the discovered issuer is off its domain; 'replace' (Google, GitHub) skips discovery. "Domain" is the last
    two DNS labels (`registrableHost`, no public-suffix list), so preset issuers must be simple vendor hosts, never
    under a multi-label suffix such as co.uk. All of this is unit-tested only; no live sign-in has checked it.
- Connectors (`src/shared/connectors.ts` catalog, `src/main/mcp/connectors.ts`, `McpService.connectors*`): curated
  presets for official remote MCP servers that become library entries (`McpLibraryEntry.connectorId`, written only by
  `connectors:add`, which takes only `{ connectorId, variant? }` and is idempotent except that a different variant
  rewrites a not-yet-connected entry in place: secrets, OAuth state and connectedAt dropped, an in-flight
  authorization aborted; a connected or 'none'-auth entry keeps its variant until disconnected (or removed, for a service with no sign-in, which has no Disconnect). Checked by unit tests
  and e2e/connectors.mjs (Disconnect, pick the other access, Connect again)). GitHub has own-app sign-in variants `app-readonly` / `app-full` (oauthClient, issuer
  `https://github.com/login/oauth`, endpoints replaced so the RFC 9207 iss check expects exactly that issuer, no
  `resource`, scopes repo, read:org, read:user, read-only through the X-MCP-Readonly header, client secret required).
  Checked by reading docs.github.com and GitHub's live authorization server metadata plus unit tests; no sign-in was
  attempted, and the scope list, GitHub accepting a 127.0.0.1 callback URL and its MCP server accepting a user-registered
  app's token are unverified. IPC `connectors:list`
  (`ConnectorInfo`), `connectors:add`, `connectors:setToken` (token connectors; prefix added in main); ipc.ts
  `connectorArgs` rebuilds both inputs (kebab-case ids at most 64 chars, a token string of at most 4,000 chars or null,
  every other shape refused, extra fields dropped; `ipc.test.ts`); everything else
  reuses mcp:* / mcpLibrary:*. `oauthClient` connectors (Google, Slack, GitHub) use the user's own client and the fixed
  redirect `http://127.0.0.1:38917/callback` (`CONNECTOR_REDIRECT_URI`, strict listen, no ephemeral fallback).
  ORGAI_MOCK=1 makes connector authorize/test network-free (mock@example.com, fake tools); the stand-in token is
  ignored outside mock mode. Unverified, every preset (`verified: false`): Google accepting a 127.0.0.1 redirect on a
  Web application client and ignoring a missing `resource`; Slack accepting an http loopback redirect at all (its docs
  say HTTPS), the `oauth.v2.user.access` response shape and the scopes it needs; DCR plus loopback on Notion, Linear,
  Sentry, Stripe, Figma and Atlassian (admin allowlist); GitHub's `X-MCP-Readonly` header. Unit-tested only.
  - Contract (2026-10-31): `ConnectorDef.aliases` (lowercase search words; `connectorMatches(def, query)`), 17
    categories (`CONNECTOR_CATEGORIES`; added crm, data, cloud, knowledge, automation, commerce, meetings), auth kind
    `{ kind: 'none' }` (no secret slot, no OAuth; connected once added; mcp:authorize answers `notRequired` without a
    flow, connectors:setToken refuses), `connectorEase(def, variantId?)` -> `ConnectorEase` 'none' | 'signIn' (oauth)
    | 'token' | 'ownApp' (oauthClient) with `EASE_ORDER` / `easeRank` (none first), every `defaultVariant` is its
    easiest variant (test), and `McpLibraryEntry.connectedAt` (epoch ms; main-only: set on authorize success, token
    set, or add of a 'none' preset; cleared by revokeAuth, token null, or losing the connector; stripped from renderer
    writes and linked specs; malformed values dropped on read) surfaced as `ConnectorInfo.connectedAt` only while the
    card is 'connected'.
  - Custom presets (engagement phase 2, `src/main/mcp/presets.ts`): `UserConnectorDef` in `<data>/connector-presets.json`
    (at most 100; `connectorPresets:list / upsert / remove`, `window.orgai.connectorPresets`), validated on write and
    read (`validateUserPreset`: kebab id not a curated id, hidden characters, caps, https urls, pinned stdio, auth
    none / oauth scopes only / token, publisher 'user', verified false, `origin` kept only as 'kit'). connectors:list
    appends them after the catalog with `custom: true`, `preset` and a ConnectorDef projection (`presetConnectorDef`;
    publisher widened to 'official' | 'user', variant transport to McpTransport with url '' for stdio);
    connectors:add / setToken work the same (`buildPresetEntry`, main-written `McpLibraryEntry.connectorCustom` so
    connectorOf looks only among custom presets; a stdio token fills secretEnv). Editing a preset never rewrites an
    entry made from it; an entry whose variant left the preset is judged from the entry alone; removing a preset with
    an entry refuses. The Team assistant catalog lists curated presets only. Unit-tested only (presets.test.ts,
    servicePresets.test.ts, connectors.test.ts).
  - Catalog (41 entries): added Google Docs, Sheets, Slides, Chat (People omitted), Intercom (US/EU), Supabase
    (read-only `?read_only=true` default), DeepWiki and Exa (keyless 'none' default; Exa also an `x-api-key` token
    variant), Cloudflare (oauth + token), Datadog (US1, EU1, US3, US5, AP1), Vercel (reviewed clients only), Asana,
    HubSpot, Box (oauthClient), PayPal (live/sandbox, oauth best effort). Second wave (2026-10-31): Microsoft Learn,
    AWS Knowledge (none), Context7 (keyless 'none' default plus a Bearer key variant), Granola, Neon (read-only
    `?readonly=true` default, full, API key), Amplitude (US/EU), PostHog, Webflow, Miro, GitLab (gitlab.com only)
    (oauth), Zoom (oauthClient, issuer `https://zoom.us`), Zapier (Bearer connection token). A "Not yet" comment at
    the end of the catalog lists vendors left out and why. Every oauthClient preset sets `overrides.issuer` (Asana
    `https://app.asana.com`, HubSpot `https://mcp.hubspot.com`, Box `https://api.box.com`, Zoom; Google and Slack
    carry endpoints); these issuers come from the probe, unverified in a live sign-in. Stripe's key variant is an
    "Agent API key" (Dec 2026 rule); Google setup names the Developer Preview Program and the "Use this client for an
    AI-powered agent" box; Slack notes say no DCR and Marketplace/internal apps only. `status` labels of the new
    entries are unverified. New ids are in renderer `BRAND_GAPS` until their marks are sourced.
  - Probe (`scripts/probe-connectors.mjs`, `npm run probe:connectors`; `--list` parses the catalog without network,
    `--only a,b`, `--out file`): token-free but network-using, so it needs the user's consent each time it runs. It
    POSTs an unauthenticated JSON-RPC initialize to every http variant, follows a 401's `resource_metadata` to the
    RFC 9728 and RFC 8414 / OIDC metadata and reports DCR, CIMD, PKCE methods, the RFC 9207 iss flag, scopes and, for
    'none' variants, whether initialize answered 200 (no credentials, no redirects, 10 s, 64 KB, JSON only, public
    https hosts only after DNS, 6 in flight). Run once on 2026-10-31 (`docs/connector-probe-2026-10-31.json`):
    every oauth entry advertises DCR; CIMD: Notion, Linear, Sentry, Cloudflare, Atlassian, Vercel, Granola, Neon,
    Amplitude, PostHog; iss: Notion, Linear, Sentry, Figma, Supabase, Cloudflare, Neon, Google; DeepWiki, Exa,
    Microsoft Learn, AWS Knowledge and Context7 answer initialize 200 without a key; Datadog US3/US5/AP1 and the
    Google Docs/Sheets/Slides/Chat hosts answer; Slack's metadata issuer is `https://mcp.slack.com` (the preset's
    slack.com endpoints are the fallback only); Zoom's resource metadata names `https://mcp.zoom.us/...`, not the
    documented URL; PayPal's POST /http answers 404, not 401, though resource metadata exists. Advertised metadata
    only: no sign-in was attempted, so DCR plus loopback acceptance is still unverified everywhere.
- Sign in with GitHub (device sign-in through OrgAI's own app, 2026-12-10):
  - Contract (`src/shared/types.ts`): `ConnectorAuth` kind `oauthDevice` (`clientId`, `scopes`,
    `deviceAuthorizationEndpoint`, `tokenEndpoint`, `issuer`, `verificationHost`; curated presets only, a custom preset
    cannot use it), `connectorEase` 'signIn'; `McpOAuthConfig.clientSource` 'builtin'; `McpAuthStatus.errorCode`
    (`McpSignInErrorCode`: expired, declined, deviceFlowDisabled, badClientId, network, badResponse, badVerificationHost,
    cancelled, superseded, surfaceRefused; device sign-ins only); `McpDeviceSignInUpdate` on the desktop-only push
    `mcp:deviceSignIn` (`window.orgai.mcp.onDeviceSignIn`); `McpAuthorizeUrlUpdate.device` for `orgai mcp auth`.
    Typecheck and the unit tests below.
  - Catalog (`src/shared/connectors.ts`): `GITHUB_DEVICE_CLIENT_ID` is set (2026-12-11) to the public client id of
    OrgAI's registered GitHub OAuth app (`Ov23liYXrY9NcA78izyr`; no secret exists or may be added), so
    `signin-readonly` (X-MCP-Readonly) and `signin-full` are listed first and `signin-readonly` is the default in every
    surface (gallery, CLI, agents' proposals). `githubConnector('')` (pure; empty or unusable id, `isUsableClientId`)
    still yields only the token and own-app variants with default `readonly`. Checked by `connectors.test.ts`.
    One live fact: one `curl` POST to `https://github.com/login/device/code` with this client id and scope
    `repo read:org read:user` on 2026-12-11 returned device_code, user_code (XXXX-XXXX), verification_uri
    `https://github.com/login/device`, expires_in 899, interval 5. Nothing else was tried live: a full sign-in, GitHub's
    MCP server accepting the token, and the scopes it needs remain unverified.
  - Mock never reaches GitHub: with `McpService` `mock` set (ORGAI_MOCK=1) `authorizeDevice` always takes
    `mockDeviceFlow` (no fetch, no browser), whatever client id the catalog holds and whether or not
    `ORGAI_MOCK_DEVICE_SIGNIN` is set (unset: one success). `enableMockGitHubDeviceSignIn` is now a no-op (the real id
    is set). Outside mock mode the stand-in id is still refused (`badClientId`). Checked by `serviceDeviceSignIn.test.ts`.
  - Flow (`src/main/mcp/deviceFlow.ts`, injected fetch, clock and sleep): POST the device code endpoint (client_id,
    scope), check every field (bounded device code and user code, user code only letters, digits and '-', expires_in
    capped at 30 minutes, interval 1 to 60 s, default 5), require verification_uri https on exactly `github.com` (no
    credentials, port or fragment) before anything is shown or opened, never use verification_uri_complete, then poll
    the token endpoint with the device-code grant: authorization_pending waits, slow_down adds 5 s (or takes a larger
    named interval), expired_token / access_denied / device_flow_disabled / incorrect_client_credentials end with their
    code, two network failures in a row are retried and the third ends the sign-in; it stops at the code's expiry, on
    cancel, on quit (`dispose`) and when a newer sign-in for the same server starts (one flow per server; the older one
    resolves 'superseded'). Messages are fixed sentences: no response text, device code or token. Checked by
    `deviceFlow.test.ts` (fake fetch, no network).
  - Service (`McpService.authorize` -> `authorizeDevice`): the code goes only to the surface that called
    (`McpAuthorizeOptions`, decided in `host/dispatcher.ts`): the calling window by webContents id
    (`DesktopHooks.deviceSignIn`, never the bus or a socket), or a terminal call that set announceUrl (the
    `mcp.authorize` announcement, which the socket server delivers only to that socket; run events are the only
    journaled pushes). Any other caller gets 'surfaceRefused' before a request. A window gone when the code arrives
    stops the sign-in. The token goes to the vault slots of a browser sign-in and the config records issuer, token
    endpoint, granted scopes, the client id and clientSource 'builtin' (no client secret: a stale one is never sent on
    refresh, and the browser flow never reuses a 'builtin' client id). Refresh only when a refresh token was issued;
    an OAuth App token has none and no expiry, and a 401 from the server reads as needs authorization (Authorize
    again). A 403 on a GitHub test after a built-in sign-in adds the organisation approval hint (owner approves on
    `https://github.com/organizations/<org>/settings/oauth_application_policy`, link pattern from GitHub's MCP host
    integration guide). Sign-out is `mcp:revokeAuth` as for any OAuth entry. Checked by
    `serviceDeviceSignIn.test.ts` (including: the user code, device code and token appear in no log call, library
    broadcast, connectors list or stored file) and `dispatcher.test.ts`.
  - Agents cannot start one: mcp:authorize is no harness tool; on the socket it needs the 'configure' scope; agents may
    not run `orgai` (self-control gate); and the device path needs a window sender or an announcing terminal call.
  - CLI: `orgai mcp auth <server>` prints the page and the code from the announcement and waits (timeout 32 minutes);
    Ctrl+C cancels. Checked by `src/cli/commands/mcp/auth.test.ts` (lines only; no host run).
  - Mock (ORGAI_MOCK=1 only): `ORGAI_MOCK_DEVICE_SIGNIN` lists the outcomes of successive sign-ins,
    comma-separated, the last repeating: success, declined, expired, pending (waits for cancel or a newer sign-in),
    disabled, badclient, network; any other value (such as `1`) means success. The code `MOCK-2468` on
    `https://github.com/login/device` arrives at once (browser never opened); the outcome lands after 1.5 s.
    Checked by `serviceDeviceSignIn.test.ts` and, through the connector dialog, by `e2e/connectors-device.mjs`
    (renderer facts: `docs/agent-notes/renderer.md` "Sign in with GitHub, renderer").
  - Security review Low fixes (2026-12-10), each checked by a unit test with a fake fetch and sink, no network:
    - L1: the preset's `verificationPath` ('/login/device') must match exactly, with no query or trailing slash, else
      'badVerificationHost' (`deviceFlow.test.ts`; `connectors.test.ts` checks the preset field).
    - L2: a token `expires_in` that is not a finite positive number up to 10 years means no expiry, and any other
      error on the device path shows the fixed 'badResponse' sentence (`deviceFlow.test.ts`, `serviceDeviceSignIn.test.ts`).
    - L3: `DesktopHooks.watchDeviceSignIn` (index.ts: webContents 'destroyed' and main-frame navigation) cancels the
      pending sign-in through `McpAuthorizeOptions.watchSink`, removed at settle (`serviceDeviceSignIn.test.ts`, fake
      sink; the Electron listeners themselves are unverified).
    - L4: a curated entry naming a variant its preset lacks resolves to no connector, gets no stored token on resolve and
      can still be removed (`connectors.test.ts`, `serviceDeviceSignIn.test.ts`).
    - L5: both device refusals (client id or secret entered, no surface) run before the older sign-in is superseded;
      'surfaceRefused' is not remembered (`serviceDeviceSignIn.test.ts`).
  - Unverified (no OrgAI app exists yet, nothing was tried live): GitHub's endpoints, field names, error codes,
    slow_down rule and expiry come from GitHub's docs as remembered when this was written; the answer for an unknown
    client id (read as badClientId on 401 / 404); the scopes the MCP server needs (undocumented; repo, read:org,
    read:user); that a GitHub App's refresh works without a client secret. GitHub's MCP host integration guide
    (github/github-mcp-server docs/host-integration.md, read 2026-12-10) confirms a host signs users in through its own
    GitHub App or OAuth App, has no dynamic registration and should not ship a client secret.

## Renderer

- Connectors (renderer): built for 40-60 services (`docs/design/ux-review-connectors-scale.md`). App settings > Connectors (pane id `mcp-library`) is the gallery (`connectors-section`, `connector-tile[data-connector][data-state][data-ease]`, `connector-action`) plus "Custom servers" below; the pane widens that settings column to 1120 px and the grid steps 1 / 2 / 3 columns (560 / 900 px container). A tile is one row (logo, name, method badge `connector-ease` from `connectorEase`: "Sign in", "No sign-in needed", "Paste a token", "Needs your own app"; one clamped line; one button): only "Sign in" and "Add" are filled, "Add token" / "Set up" are outline. Order (`lib/connectors.ts` `sortForGallery`, `gallerySections`): Connected (connectedAt desc, then name), then attention states, then by ease and name; past 24 entries the default view groups under "Easy sign-in" / "Needs a token" / "Needs your own app" and category chips appear. Filter chips (`connector-filter[data-filter]`, `aria-pressed`: All, Connected, Easy sign-in, categories), ranked search (`matchRank`: name, then aliases, vendor, category, description), a polite count (`connector-results-count`) and a no-results card with "Add a custom server". The tile grid is one tab stop (`useRovingFocus`, arrow keys). `requestConnector(id)` (`lib/settingsTarget.ts`, kebab-case ids only) deep-links to a tile: `ConnectorGallery` reads the key on mount or on `orgai:settings-section`, clears search and filters, scrolls, focuses it, sets `data-highlight` for 2 s and announces "Showing <Name>". State label "Not signed in" (was "Needs setup"). `ConnectorDialog` leads per method (`dialogTitle` / `dialogLead`: "Sign in with X" + "Opens your browser. No keys to paste."; "Add X" + "No sign-in needed."; the access choice first, then the token field (the variant fieldset renders in one stable slot before the form for every auth kind, so a radio keeps focus when the variant's auth kind changes; its legend reads "Access and sign-in" when a connector's variants mix auth kinds (GitHub), else "What agents can do"; changing the radio clears typed token / client id / client secret; while connected, `connector-locked` (the fieldset's `aria-describedby`) says Disconnect to change it, or "Remove the service and add it again" for a 'none'-auth service; the notes and honesty line still follow the form for token variants; `connect()` refuses with "This service was connected with a different access level. Close and open it again." when `connectors.add` returns an entry on another variant); own app "About 10 minutes, once." with an "I already have a client ID" shortcut that collapses the steps; `connectStep` 'none' makes no authorize call and has no Disconnect) and shows the "not yet tested" note once (`connector-dialog`, `connector-connect` in the footer). Access can be changed in the dialog until the service is connected (`connector-variant[data-variant]`); `connector-locked` shows only while connected (Disconnect to change it). Team > Catalog "Add a service" (`AddServiceDialog`, `mcp-add-service`) is a search-first listbox picker (`add-service-search`, `add-service-count`, `add-service-ready` section "Ready to use", `add-service-option`, in-project services say "Manage roles" and jump to their row, one footer row: `add-service-other` with `-assist`, a "Can't find it?" menu `add-service-more` holding `-link` and `-custom`; Easy sign-in is a toggle that combines with a category and All resets both; search also matches the ease words); The picker's first section is "Your servers" (`add-service-yours`, rows `add-service-library-option[data-id]`): the user's saved library servers that are not connectors (`lib/connectors.ts` `libraryMatchRank` / `filterLibrary`: name, then description), "Add" links them with a roles step (`add-service-library-dialog`, or at once for a role-started add or a project with no roles), a linked one says "Manage roles" and jumps to its `mcp-row`; the count includes them and an empty search offers `add-service-empty-custom`. `connected-service-row`, `connector-use`; `ConnectedServices` folds unused services past 8 behind `connected-more`. Role inspector `role-services` shows brand marks and caps at 5 with "and N more". Plain words only in this path (service, sign in, can read / can read and change). e2e: `e2e/connectors.mjs` (in e2e:free). Walks: `docs/design/ux-review-connectors-2.md`, `-connectors-scale.md`. Not done: Tools sections order / "Services, N connected" count (Team-tab files), the old `.svc-pick*` rules in styles/mcp.css are now unused.
