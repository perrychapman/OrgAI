# Adaptive scheduling in team sessions

Measured on Windows on 27–28 December 2026 UTC. [Issue 119](https://github.com/perrychapman/OrgAI/issues/119) covers code projects and engagements. The [operating guide](../../docs/design/session-loops.md#changing-priorities) describes the decisions the lead can make.

## What changes in the app

A person describes the outcome and can change priorities in the conversation. Existing team defaults, role permissions, plan approval, stronger-model confirmation and caps remain in force. The only added explanation is a brief reason inside an expanded assignment.

[Code example in light mode](./screenshots/code-light.png) · [Engagement in dark mode](./screenshots/engagement-dark.png)

The keyboard walkthrough opens **Live → Plan**, verifies that the reason is concealed, expands it and checks the visible bounds and final acceptance. The simulated source discrepancy changes a waiting task from simple to complex without replacing the task. Both screenshots use a mock connection.

## Dispatch and staffing

The [paired replay](../../scripts/bench-adaptive-work.mjs) runs each checkout’s SessionLoop and StaffingBook with identical scripted inputs. The previous version is `db74a34f`. Each project kind has 19 cases. Of these, 16 name an expected first task after the open slot becomes available. The others test staffing, pauses or review independently.

| Project | Previous first choice | Adaptive first choice | Previous staffing misses | Adaptive staffing misses |
| --- | ---: | ---: | ---: | ---: |
| Code | 7/16 | 16/16 | 4 | 0 |
| Engagement | 7/16 | 16/16 | 4 | 0 |

The candidate passed 294 checks and accepted 118 scripted reports. The older controller made 24 ordering errors and eight staffing errors. It launched 116 reports, so its replay includes two fewer per-report acceptance checks. The first-choice figures use identical denominators. Neither arm had a safety or review assertion failure. These checks measure the controller. They do not grade a model’s answer.

The scenarios change emphasis, timing, dependencies, available information, task difficulty, fixed staffing and access mid-session. Controls keep the goal stable or disable learning. The history case uses three synthetic verified durations, then compares the same deadline with learning set to adaptive, record only and off. Separate tests cover conflicts while awaiting a source read or provider launch, reopened inputs, suppressed duplicate reminders, and roles with fixed models.

The priority calculation uses the original plan order to resolve write conflicts. It propagates the current focus and deadlines backward through prerequisites. A task with no useful time estimate is provisionally allotted five minutes. The fifteen-minute pressure window, one-minute deadline bands, five-minute age bands and capped credit for shared dependents are scheduling heuristics. They require no setup. An active worker keeps its staffing until it finishes or is stopped.

A local sensitivity check used 40 tasks in eight parallel chains. It changed the focus, completed a prerequisite, withdrew focus and introduced a pending input. Across 512 paired variations, renaming IDs and changing the language of task titles left the ordering identical. The median calculation took 0.37 ms and the 95th percentile took 0.58 ms after warmup on this Windows machine. This times local ready-step ordering, not provider latency. The repeated graph shapes test invariance rather than 512 different business scenarios.

## What the live comparison tests

The signed-in Claude and Codex trials used synthetic data. The final fixtures concern animation panels and a museum exhibition. Both versions see the same work and one follow-up from the user. One variant confirms a draft. The other changes an input rule and reverses which result is needed first. No fixture tells the lead which steps to create, whether to supply work estimates, or which tier to use.

The lead has one worker slot and up to five worker starts, subject to the guard on turns and tool calls. It must provide four correct values and two distinct checked results. The runners use the same eligible models and effort levels in both arms. A stopped session scores zero on all planned tasks. Tokens, time and spend compare only completed pairs with the corresponding measurement in both arms. Reported total tokens include cached input and output.

- **Complete answer** means all four final values matched the fixed answer key.
- **Independent checks** require two different accepted reviewers, one with the correct selection and another with the correct state or schedule. After a changed decision each must have started after the update. A correct result expressed only in unsupported free text receives no credit.
- **Verified handoff** requires both of the above. An acceptance message alone is insufficient.
- **Observable first choice** requires both correct sections from different workers launched after the update. The controlled replay is the more direct measurement of scheduling.

| Group | Pairs planned | Pairs measured | Previous complete | Adaptive complete | Previous verified | Adaptive verified |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All | 24 | 22 | 18/24 | 20/24 | 15/24 | 16/24 |
| Code | 12 | 11 | 10/12 | 10/12 | 8/12 | 7/12 |
| Engagement | 12 | 11 | 8/12 | 10/12 | 7/12 | 9/12 |
| Claude | 12 | 11 | 10/12 | 12/12 | 10/12 | 10/12 |
| Codex | 12 | 11 | 8/12 | 8/12 | 5/12 | 6/12 |
| Prior rule confirmed | 12 | 11 | 8/12 | 9/12 | 7/12 | 7/12 |
| Rule and priority changed | 12 | 11 | 10/12 | 11/12 | 8/12 | 9/12 |
| Low lead effort | 8 | 7 | 6/8 | 7/8 | 5/8 | 5/8 |
| Medium lead effort | 8 | 8 | 6/8 | 7/8 | 5/8 | 6/8 |
| High lead effort | 8 | 7 | 6/8 | 6/8 | 5/8 | 5/8 |

The two providers and three lead effort levels span both project types and both follow-ups. The worker tier and effort are separate choices. Group rows overlap. Combining all questions, the previous version returned 85/96 correct fields and the adaptive candidate returned 88/96.

| Matched usage | Token change | Previous estimate | Adaptive estimate | Previous mean | Adaptive mean |
| --- | ---: | ---: | ---: | ---: | ---: |
| All | 7.3% higher | $0.5112 | $0.5965 | 73.3 s | 82.7 s |
| Code | 24.9% higher | $0.1870 | $0.2575 | 66.9 s | 80.5 s |
| Engagement | 3.9% lower | $0.3242 | $0.3390 | 79.6 s | 84.9 s |
| Claude | 5.2% lower | $0.3759 | $0.4347 | 62.4 s | 63.4 s |
| Codex | 32.0% higher | $0.1353 | $0.1618 | 84.1 s | 102.0 s |
| Prior rule confirmed | 5.3% higher | $0.2446 | $0.2674 | 64.7 s | 78.0 s |
| Rule and priority changed | 9.1% higher | $0.2666 | $0.3290 | 81.8 s | 87.3 s |
| Low lead effort | 3.7% higher | $0.1368 | $0.2014 | 64.5 s | 77.9 s |
| Medium lead effort | 0.6% higher | $0.2159 | $0.2060 | 73.3 s | 72.2 s |
| High lead effort | 19.4% higher | $0.1585 | $0.1890 | 82.0 s | 99.5 s |

Across 22 matched pairs the previous version used 5,481,765 total tokens and the adaptive candidate used 5,883,241. Estimated usage per complete answer was $0.0284 and $0.0314 respectively. The corresponding values per fully verified handoff were $0.0341 and $0.0373. There were 58 and 61 worker starts in the matched sessions.

Both independent checks were correct in 18 of 24 previous sessions and 17 of 24 adaptive sessions. More adaptive sessions combined these checks with a fully correct final answer. On code tasks, verified handoffs fell from eight to seven. On engagements, they rose from seven to nine.

The lead supplied scheduling signals in 23/23 measured candidate sessions and changed at least one of those signals for an existing step in 15. It used at least one conditional draft in 15. First-check order was observable on 11 previous and 10 candidate sessions. Of those, 9 and 10 respectively started with the higher-priority check. The observation depends on both workers returning correct answers and is vulnerable to selection bias.

## How the implementation evolved

The early comparisons informed the changes. They are not independent replications. Each row counts complete answers and verified handoffs against the planned sessions in that arm, even if a guard stopped a run.

| Comparison | Matched | Previous complete | Adaptive complete | Previous verified | Adaptive verified |
| --- | ---: | ---: | ---: | ---: | ---: |
| Queue and grants, 8 per arm | 8 | 2 | 4 | 1 | 2 |
| Revised guidance, 8 per arm | 8 | 4 | 5 | 1 | 1 |
| New scenarios, 8 per arm | 5 | 4 | 4 | 3 | 2 |
| Three effort levels, 24 per arm | 22 | 16 | 16 | 12 | 11 |
| Before the handoff correction, 24 per arm | 19 | 16 | 11 | 12 | 4 |
| After the correction, 24 per arm | 22 | 18 | 20 | 15 | 16 |

The fourth and fifth rows share comparison runs. The final row reuses those Claude controls and uses a new paired Codex comparison. The first two rounds use different tasks from the final comparison. The later rounds reused cases after inspecting results. These are development measurements on repeated examples. No success percentage should be generalized to other customers.

An early live comparison exposed more costly workers after inputs changed and some checks performed against provisional facts. On Claude the intermediate controller delivered 4 of 12 verified handoffs. The version with clearer automatic staffing guidance and preserved estimates on same-scope handoffs reached 10/12. Multiple changes and sampling variation prevent attributing the difference to one cause.

The comparison uses the previous dev runtime db74a34f. Claude was measured during development of ebcf176d, before the last guards for repeated neutral handoffs and a replacement plan reusing a step ID. The final Codex comparison ran both versions again with the corrected runner at 66bb2a54 and the candidate application at 5c452bcc. Both arms within each provider had identical synthetic task text and grading keys.

Across this study 173 live attempts, including 11 stops, recorded approximately $4.1904 in usage estimates. This covers development rounds, guard diagnostics and the final comparison. It excludes the earlier project-map study, offline work and development-assistant usage. Pricing can be incomplete at a stop and can differ from an actual invoice.

## Reading these results

In the 22 matched sessions per version, aggregate tokens were 7.3% higher, estimated spend was 16.7% higher and mean elapsed time was 12.9% higher with adaptive scheduling. The estimated cost per verified handoff was 9.4% higher. One example per combination is too little evidence to choose a universally preferred effort or predict savings.

In the 22 matched pairs, cache reads accounted for 361,922 of the net 401,476 additional tokens. Other input rose by 19,479 tokens, output by 13,511 and cache writes by 6,564. Cached input has different pricing from uncached input.

In two Codex code tasks where the user confirmed the original rule, the low and high effort leads took 11 turns each, compared with five and four previously. Together these two pairs added 533,452 tokens. Other runs offset part of the increase. Codex workers ran on the same Sol model in both versions, with 30 previous starts and 33 adaptive starts. Codex tool calls increased from 204 to 263.

Both Claude arms launched 28 workers. Sonnet ran 27 of those assignments on the adaptive version and 20 on the previous version. Recorded worker estimates increased from $0.2434 to $0.3002. This accounts for about two thirds of the combined spend increase. The individual decisions varied with the lead's instructions. This comparison cannot tell us whether a cheaper worker would have produced the same answer.

The lead models were `claude-haiku-5-5` and `gpt-6-luna`. Each session had a $0.65 estimated ceiling. The final comparison includes 2 stopped attempts. The records are `hh-base-claude-code-change-high` (`unexpected-tool-refused`), `hql-new-codex-engagement-stable-low` (`adaptive-tool-call-refused`). Their planned outcomes remain in the denominator. Their pairs are excluded from usage comparisons.

We caught a measurement defect in the first Codex runner. A lead could appear idle while a native specialist was still working. Both Codex arms were rerun. Only the corrected 24 Codex records contribute to the final comparison. The runner now waits for a new lead turn, checks active reports and specialist phases, and requires 300 ms of stable inactivity before it captures the result. It observed a handoff still in progress after lead inactivity in 1 of the 23 measured Codex sessions. The earlier attempts remain in the study cost.

## Validation

On the final app code, typechecking, the production build and 20,009 unit tests passed. The unit runner skipped 275. The separate script suite passed 312 tests and skipped three. All 11 selected desktop and command-line scenarios passed, plus the engagement version of the adaptive walkthrough. Independent review covered stale evidence, spend, launch permissions, reassignment and the benchmark correction.

## Additional checks and limitations

The local Claude Messages and Codex Responses gateways ran actual adapter processes with isolated mock credentials. A waiting assignment kept its ID while a conflict raised the planned Claude worker to Everyday/high. The Codex reassessment selected Deep/high, then Everyday/medium under a tighter ceiling. Both waited for the prerequisite. The fixtures also check unauthorized source handles and redaction. No actual enterprise endpoint was exercised.

The earlier session benchmark now covers unknown follow-ups even when all known tasks are running. It distinguishes speculative work that was abandoned from a useful draft. With a useful draft the successor started at handoff, compared with three preparation ticks after handoff on the reactive path. Ticks are simulated. In the staffing comparison the reference is an unpinned standard assignment on Everyday/medium. The previous script chose a pinned Deep/high reference for work the harness had begun classifying as standard. That mismatch reproduced on the previous dev revision. A separate test now ensures the controller refuses an unmeasured comparison. In the matched fixture it reused Fast/low, withdrew it after a failed check and recovered on Everyday/medium. These costs are scripted.

The project history benchmark checked 56 runs, including eight unchanged procedure reuses and eight changed-source comparisons. The duration forecast uses three to seven matching positive observations. A correction resets the sample. An adverse input prevents a learned discount. A user who chose Spend less can still get a first-pass lower-price model with high effort under the existing price and capability rules.

The plan fields add 1,107 serialized characters to the default team lead’s tool definitions on both adapters. Worker and single-assistant definitions were unchanged. In a fixed six-step example, the seven routine tool replies went from 528 to 225 o200k_base tokens. Including the three relevant tool definitions and session specialist guidance, Claude went from 1,932 to 1,760 tokens on code and 1,970 to 1,769 on the engagement. Codex totals were four tokens lower in each case. This isolates one part of the exchange. It excludes model output, facts, plan arguments, caching effects and all other context.

## Reproduction

The baseline argument imports and runs code from another checkout. Use only a trusted checkout with locked dependencies installed.

```powershell
node scripts/bench-adaptive-work.mjs --baseline <trusted-previous-checkout> --json
node scripts/bench-project-memory.mjs
node scripts/bench-session-loops.mjs --output <new-output-folder>
```

After a build, run `node e2e/adaptive-work.mjs` and add `--engagement` for the other walkthrough. The two local gateway fixtures are `scripts/smoke-loop-proxy.mjs` and `scripts/smoke-loop-codex-proxy.mjs`. Add `--capped` to the Codex version for the ceiling test.

The optional live runner spends provider usage and requires prior consent. See [the guarded runner](../../scripts/smoke-session-loops.mjs), [fixture oracles](../../scripts/lib/adaptive-bench/holdout.test.mjs) and [paired summary](../../scripts/bench-adaptive-report.mjs). To compare revisions, install the same test-only runner and fixture modules in each isolated checkout. Choose the same provider, model, budget, `--lead-effort`, `--adaptive-trial stable` or `--adaptive-trial change`, `--holdout` and project kind on both sides. Use `--engagement` for engagements. Counterbalance which version goes first on a fresh comparison. In this study the Claude comparison reused previously measured control sessions. Each final Codex pair ran in parallel on the same account, which can affect latency and caching.

Store each JSON record as `ROUND-ARM-PROVIDER-KIND-VARIANT-EFFORT.json` using arms `base` and `new`, providers `claude` and `codex`, and kinds `code` and `engagement`. Score saved results without provider calls with `node scripts/bench-adaptive-report.mjs <folder> hpl:low:holdout hpm:medium:holdout hph:high:holdout`.
