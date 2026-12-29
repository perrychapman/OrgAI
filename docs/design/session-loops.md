# How a session chooses and checks specialists

A lead can discover a new task while its team is working. It gives the task a name, an objective, a method and a check. The assignment lasts for the current team session. An included role supplies the permissions, tools, connection, staffing limits and review requirements. A specialist cannot grant itself more access or satisfy a required chain of reports by claiming it ran.

For an engagement, the lead might find that one regional total is unreliable. While a worker locates the current ledger, the lead can prepare a reconciliation specialist, specify which records would require a follow-up, and decide how to check the result. It starts no extra worker when the evidence shows there is no discrepancy. In a code project the same pattern applies when an interface change may require a migration.

## Following a run

In **New run → Team → Who works on it**, **Let the lead add specialists** starts on when the project allows automatic continuation and the lead can delegate to an included role. Turn it off for a single run to keep ordinary team delegation. Setup, quick work, restricted sessions and one-assistant runs do not activate this controller.

The **Plan** strip gives a short status. Open **Plan** for the work attached to each step, or **Related work** for an assignment without a current step. Expand the specialist to see its objective, check, prerequisites, task type, staffing and any public correction. The plan distinguishes a role, a temporary specialist and the attempts that specialist made. **View attempt** opens the corresponding worker in **Agents**. A draft takes no agent slot or checkout.

**Accepted by lead** records the lead's judgment about a particular completed result. The lead should inspect the underlying source, run the relevant test or obtain an independent report. An acceptance statement alone does not prove a fact. Existing delegation requirements, user approval and integration checks continue to apply.

## Decisions in the running session

1. **Look ahead.** A lead can investigate follow-ups on its existing turn. If it ends a turn while reports are live, the continuation driver can offer a single lookahead for that wave. It shares the run's automatic continuation allowance. Spend less skips that extra speculative turn. A card, hold, interrupt, usage limit or exhausted budget prevents new work.
2. **Prepare.** The lead calls `specialist` with `action: prepare` and an authorized role slug. `step` binds the assignment to an existing plan step. `after` identifies prerequisites. The lead can prepare work before it has a step, then attach it when it becomes concrete. `when` keeps uncertain work conditional. After the handoff the lead must release it with evidence, revise it or retire it.
3. **Start once.** The controller reconciles plan, staffing and worker changes, coalescing repeated signals. It checks live capacity, approvals, path dependencies and the role's route. The adapter reserves the assignment version and checks it again at the provider boundary. An aborted start releases its slot. Real work counts toward the run's limits. A pending provider shutdown retains its slot and final usage.
4. **Correct.** A short `guide` can steer the active worker. `handoff` carries case-specific facts. `method` supplies a revised reusable procedure. A fresh attempt uses `retry` with the failed check and corrected inputs or a changed method. Retrying cannot change the success criterion. Reopening a prerequisite, changing completed evidence or replacing a checked result invalidates stale acceptance.
5. **Reuse.** A lead can send a previously accepted method to a current worker, refer to its ID on another assignment, or queue that reference while its source is still running. Deferred reuse waits for the verified result, including through retries. On the same route and role, the controller also recognizes a repeated method or a matching check when a method is omitted. It does not copy the earlier case's private inputs or failure notes.
6. **Finish.** Open assignments must be resolved before the specialist plan completes. The controller keeps at most eight open assignments, 32 total definitions, three started attempts per objective and three distinct guidance sends per attempt. Project caps can be lower. The user can interrupt work and stop workers. The run retains bounded display history. Executable definitions and private method state are discarded on session end. Separate project learning settings continue to govern ordinary staffing history.

## When a report is delayed

The lead continues independent work while a specialist starts, works or finishes integration. A premature check returns `WAITING`. It applies no change and queues no acceptance. The lead can send a short correction to an active worker. Repeating a preparation or a release returns the current status of the same live version. Once a report arrives, the lead checks it against the brief. If the evidence changes, `RECHECK` tells the lead which input needs attention and whether to reopen a step, retry with current facts or retire obsolete work. Repeating the old observation cannot approve a replacement result.

**Stop unconfirmed** means the provider has not confirmed shutdown. The worker still occupies a slot. Its result cannot be accepted. Retry **Stop** or end the session.

Before closing a plan, the lead can receive one reminder about missing independent checks or conflicting values. For a structured summary, the harness compares shared top-level fields with current accepted JSON reports. The reminder names the assignments to compare without copying field names or values. A later user update calls for reviewing what changed. The comparison cannot judge free text or prove the final message correct. Existing review requirements still apply.

The lead receives the assignment ID and the next review action with the report. If every available step still depends on the same review, one targeted recovery message replaces repeated reminders. The plan stays open if the check is unresolved. A different report, new instructions or independent work can move it forward.

For a requested JSON response, the lead can also compare a structured plan summary with simple field and type declarations. If separate reviewers were requested for named sections, two reviewers returning the same section do not establish separate coverage. These are reminders to check the answer. The harness leaves the final wording to the lead.

When you promise a decision, the lead can work on independent steps and wait for your update. It checks an unclear blocker once. When your decision arrives, the lead can keep the requested format and review count. It compares earlier checks against the new inputs before assigning more work. A change in priority alone leaves valid checks in place.

## Changing priorities

The lead revisits priorities during a team run. Say what changed in the conversation. No setup is required. When one slot is free, a two-minute check that unblocks a decision can move ahead of a long analysis. **Live → Plan** can show why the order or effort changed inside the assignment.

The harness orders work that can start. It honors the current focus and what it depends on, then considers time remaining, uncertainty that could invalidate other work and the results each task unlocks. Time already waiting and the original order break close ties. An independent task can start while another waits for promised information.

The lead can label missing evidence it should seek and pending evidence it expects to receive. A pending assignment can be drafted before the facts arrive. The lead releases it with fresh inputs, revises it or retires it. A new unresolved prerequisite can withdraw that release before launch. The harness does not spend additional lead turns polling a plan waiting only for promised inputs.

A change of order leaves useful work running. The harness revisits pending assignments before the provider starts work. A new conflict can invalidate an earlier acceptance, even when the downstream task still calls its inputs confirmed. An active worker keeps its model. The lead can guide it or try another approach after checking its result.

On a timed repeat assignment without a current estimate, project learning can use the median of three to seven successful runs on the same task, evidence, method, model, effort and connection. A correction resets this sample. The estimate is local to the run. Priorities and deadlines are never learned across projects.

## Model and reasoning effort

The lead can request a supported tier or an exact catalog model, request effort separately, or classify the assignment. Classification uses the work involved. A short answer can still require following many state transitions.

| Work the lead identifies | Balanced starting point | Example |
| --- | --- | --- |
| Simple | Fast, low | Read one value from a supplied table |
| Standard | Everyday, medium | Apply a known rule and rank eligible records |
| Complex | Everyday, high | Trace dependent changes or reconcile revisions |
| Critical | Deep, high | Resolve an ambiguous contract across systems |

**Spend less** can use Fast at high effort on a first standard or complex assignment when both unit prices are lower, the exact model is eligible and the role can supply that effort. The choice is rechecked before dispatch. A retry can return to the ordinary configuration. **Finish sooner** starts complex work at Everyday with medium effort and skips opportunistic staffing reuse. The lead can supply a specific model or effort when the evidence warrants it. Actual capability, the project's fixed settings, approved plan, role bounds, stronger-model confirmation, price availability and budget remain authoritative.

When two comparable configurations have already passed the same check with the same method in this session, a later unpinned, eligible assignment can reuse the cheaper configuration. The comparison requires complete positive cost data, matching role, route and task class, a clean first pass, and lower observed cost without raising either unit price. It starts no extra trial. A regression withdraws this preference. Neither a lower unit price nor a lower effort guarantees a lower bill.

A timeout, a missing reply or an interruption alone keeps the previous model and effort for an ordinary report on the same work. A different plan estimate can change the choice. A confirmed assertion failure from a configured project test can justify a stronger retry. A specialist uses its own latest assessment once. Its launch does not raise the tier a second time.

Claude uses separate SDK queries for new specialists. Codex can start native threads. Other authorized connections use the bridge. Provider-specific deployment IDs stay on their connection. The model and requested effort reach the provider boundary. A provider may change how it implements effort internally.

## Passing exact inputs and checking direct answers

When a worker needs records from the user's current message, the lead can select `inputLines` using one-based line numbers, counting blank lines. This accepts at most 12 lines and 2,400 characters including any additional handoff. Only the lead's own connection and adapter are eligible. The source excludes internal guidance, earlier turns, attachments and files. A new send invalidates the old selection before dispatch. A superseded or interrupted send cannot replace the source for a newer turn. Sensitive-looking values are refused. The line selection never travels with an accepted method.

On an eligible team run, the existing first-turn reminder can ask a lightweight lead to check a complex, risky or parallel request that received a direct, tool-free answer. The same applies to a request for extra verification. A lead closing a plan with only planning activity can receive a single reminder to check the error-prone parts. This applies from three work steps, or two with a Fast or low-effort lead. The lead decides how to check the work. A simple answer can stay with the lead. This does not bypass plan approval, a hold, a user's instruction to work alone or a project's review settings.

## Project memory

On desktop team runs, the lead can adapt a check from the same project, role, task and connection. The local learning store holds step names, outcome flags and fingerprints for up to 90 days. The original instructions, reports, source contents and client facts stay out of that store. A changed source calls for a comparison. A correction calls for a fresh check. Use **History → Agents → Run feedback** to mark a session corrected or forget its learning. No setup is required.

Learning a procedure and choosing a cheaper worker require different evidence. An unpinned assignment can switch based on project results after at least two comparable runs on the baseline and three other runs on the cheaper configuration passed independent checks. Costs must be known, and even the most expensive qualifying alternative must beat the cheapest baseline example. The host rechecks permissions and current prices. Critical work is excluded from this optimization.

An authorized lead can call `project_map` to locate code, callers and tests or current engagement evidence. It can follow a result by reference and line number. The lead verifies cited versions before worker startup and acceptance. A source reference never grants a worker new access.

## Reproducing the checks

Run `node scripts/bench-adaptive-work.mjs` for the offline dispatch comparison. Add `--baseline <trusted-checkout>` to compare against a second installed checkout. The replay runs code from both checkouts. Use `node e2e/adaptive-work.mjs` and `node e2e/adaptive-work.mjs --engagement` after building to inspect reassessment in the desktop app.

`node scripts/bench-project-memory.mjs` exercises repeat runs, changed sources and corrections offline. For a desktop walkthrough after building, run `node e2e/project-memory.mjs` and then add `--engagement`. The opt-in goal comparison normally allows three worker turns. `--goal-retry` with `--tier-trial goal` allows the fixture's fourth worker turn. All live tests require prior approval.

For a less directed live comparison, `--tier-trial goal` passes a single request with three independently checkable answers. The benchmark leaves the lead's delegation, verification and acceptance decisions intact. It scores the combined answer after automatic continuation settles. `--lead-effort medium` or `--lead-effort high` changes just the lead for this comparison. The default test lead uses low effort to expose under-verification. This is a deliberate test setting, separate from the project's configured lead effort.

Run `node scripts/bench-verified-delivery.mjs` to reproduce the offline handoff, interruption and CI checks in both project types. Add `--baseline <trusted-checkout>` to compare two local builds. The [delivery study](../../.design/verified-delivery/MEASUREMENTS.md) separates simulated reminders from measured provider traffic.

Run `node scripts/bench-session-loops.mjs --output <directory>` for the offline comparison. Optional `--tokenizer-path <absolute-path-to-js-tiktoken>` measures the fixture's text with `o200k_base`. The script verifies generated engagement briefs and executes generated code fixtures. It compares preparation timing, no-impact work, slots, retries, corrections, compaction, transfer payloads and a simulated staffing regression. Scripted ticks measure scheduling opportunities. They do not measure provider latency.

Run `node scripts/smoke-loop-proxy.mjs` and `node scripts/smoke-loop-codex-proxy.mjs` for isolated local protocol checks with the installed provider binaries. Add `--capped` to the Codex check for a lower role ceiling. These exercises use synthetic responses and local deployment IDs.

After a build, use `node e2e/session-loops.mjs` or add `--engagement`. The latter also checks that a run-specific opt-out reached the host. Set `ORGAI_LOOP_SHOTS=1` for desktop captures at multiple widths and in both themes.

`scripts/smoke-session-loops.mjs` runs offline with `--mock`. Live invocations spend tokens and require the account owner's permission. Each needs `--yes`, an explicit provider, lead model and budget. `--objective` checks two real reviews and method transfer. The separate `--tier-trial` mode runs one three-case comparison with fixed worker inputs and an independent local answer check. Its controls are `fast`, `fast-medium`, `fast-high`, `everyday`, `everyday-high` and `deep`. `auto`, `cost` and `speed` let the lead classify the cases. Add `--engagement` for the engagement set. It reports model and effort sent, observed model, correctness, usage and timing. No provider bills or internal reasoning traces are available to this check.
