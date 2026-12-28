# Specialist handoffs on delayed connections

[Issue 120](https://github.com/perrychapman/OrgAI/issues/120) follows [adaptive ordering](./MEASUREMENTS.md). The reported problem involved a Databricks proxy. The exact controller messages were identified in the shared host and reproduced with delayed responses on local gateways. No enterprise traffic or private project data was used.

**On the 21 matched live pairs, the lead made 17% fewer specialist requests and used 13.5% fewer tokens.** Of 24 planned sessions per version, fully verified handoffs rose from 12 to 14. Exact final answers fell from 17 to 16. See [the full breakdown](#signed-in-comparisons) for differences by provider and project type.

## What changed

The lead gets a waiting receipt when an assignment is starting, running or awaiting integration. A provider that cannot confirm shutdown still produces a hard refusal. The worker keeps its slot and its report cannot be accepted. The harness leaves that version attached and keeps other eligible work moving. On a blocked startup with no provider report, the continuation driver can wake the lead once it is able to act. Tests include a failed source query, a provisional Codex child, two outstanding decision cards, interruption, a later user turn, the continuation limit and teardown.

A fact-only revision for an eligible active worker uses the existing guidance channel. Conditional drafts, blocked assignments and returned reports get different next actions. A retry after the underlying input changed can preserve the cheaper staffing. New conflicts and failed reasoning checks can still justify more effort. A worktree test gate can justify increasing the tier for an ordinary report. A timeout by itself cannot. The role ceiling, fixed configuration, provider catalog, routing, pricing and approval gates still apply.

A replacement result needs a fresh observation. An earlier acceptance cannot certify a future report. An explicit retirement can discard unused or invalidated work without marking the step done. Closing a plan can trigger a single reminder for a shortfall in requested reviews or a field that disagrees with current, accepted structured results. The comparison checks common top-level fields on bounded JSON objects. It cannot validate arbitrary prose, prove the final message was correct or turn one worker into two independent reviewers.

## Controlled reproductions

The [handoff benchmark](../../scripts/bench-adaptive-handoffs.mjs) loads each revision’s session controller and staffing book. Every sequence is repeated on a code project and an engagement. It checks actual state, including worker identity, launches, chosen staffing and final acceptance. A more polite reply alone cannot earn a passing outcome.

| Sequence | Previous dev | Updated | What was checked |
| --- | ---: | ---: | --- |
| Repeat an early acceptance when the report arrives | 0/2 | 2/2 | Require a new observation |
| Restate the same prerequisites and paths in a different order | 0/2 | 2/2 | Keep the worker and accept the checked report |
| Correct source data after a worker starts | 0/2 | 2/2 | Reject stale work and retain staffing for the same simple task |
| Reissue a conditional release | 2/2 | 2/2 | One launch after fresh evidence |
| Resolve an approval hold | 2/2 | 2/2 | Nothing launched during the hold |
| Retry after a timeout | 2/2 | 2/2 | Keep the existing model and effort |
| **Total** | **6/12** | **12/12** | |

The broader ordering benchmark passed all 296 assertions for each version, picking the expected next task in 32 of 32 comparable cases and accepting 118 scripted reports. This comparison adds an explicit continuity check for the worker active during premature acceptance. The project-memory benchmark passed 56 synthetic sessions, including eight unchanged-procedure reuses and eight source revisions. The proactive benchmark verified 26 artifact comparisons plus invalidation, dispatch contention and staffing checks.

## Gateway coverage

The proxy fixtures run real Claude and Codex adapter processes against loopback HTTP routes resembling Databricks. The first worker holds its response while the lead attempts acceptance. On the previous code that operation produced the reported active-worker refusal. With the update, the lead waits, sees the returned report, supplies fresh evidence and successfully checks both assignments. The tests also assert that the transcript contains only a fixed waiting receipt, rejects an unissued source handle and excludes sensitive test markers.

The Claude Messages test issued 15 local requests. Codex Responses issued 17 per configuration, including one with a model ceiling. Each simulation made exactly two worker requests and accepted both final reports. They cannot verify enterprise authentication, network policies, gateway-specific deployment limits, TLS handling or the exact sequence on the user's other computer.

## Signed-in comparisons

The live comparison uses the same fictional panel and museum tasks, protected tool set, oracle and 0.65 USD per-session estimated ceiling as the earlier study. Claude used `claude-haiku-5-5` and Codex used `gpt-6-luna` as leads. Each provider ran code and engagement tasks with a confirmatory or changed follow-up at low, medium and high lead effort. Both versions could choose worker tiers and effort within the same limits.

A complete result has all four requested values correct. A verified handoff also needs distinct accepted workers with correct evidence for each required section. Reviews following a changed decision must start after the update. Missing, stopped or unverified sessions cannot earn a successful outcome. The benchmark grades a strict structured interface, so a differently formatted answer may miss credit. Groups overlap.

| Group | Completed pairs | Complete answers | Verified handoffs | Correct fields |
| --- | ---: | ---: | ---: | ---: |
| All | 21 | 17/24 → 16/24 | 12/24 → 14/24 | 79/96 → 77/96 |
| Code | 10 | 7/12 → 6/12 | 6/12 → 5/12 | 36/48 → 36/48 |
| Engagement | 11 | 10/12 → 10/12 | 6/12 → 9/12 | 43/48 → 41/48 |
| Claude | 12 | 12/12 → 10/12 | 12/12 → 10/12 | 48/48 → 46/48 |
| Codex | 9 | 5/12 → 6/12 | 0/12 → 4/12 | 31/48 → 31/48 |
| Rule confirmed | 9 | 9/12 → 6/12 | 6/12 → 6/12 | 38/48 → 31/48 |
| Rule changed | 12 | 8/12 → 10/12 | 6/12 → 8/12 | 41/48 → 46/48 |
| Low effort | 7 | 5/8 → 5/8 | 4/8 → 4/8 | 25/32 → 26/32 |
| Medium effort | 8 | 6/8 → 6/8 | 4/8 → 5/8 | 27/32 → 28/32 |
| High effort | 6 | 6/8 → 5/8 | 4/8 → 5/8 | 27/32 → 23/32 |

Each arrow goes from the previous dev to the updated controller. The next tables compare only completed pairs with measurements on both sides. A refusal includes any declined specialist operation, including invalid or stale IDs. A wait or a recheck means the requested action could not finish yet. For that reason the broader count includes all three responses. Some calls can fail for legitimate reasons, including permission or budget limits.

| Group | Specialist requests | Refusals | Waits and rechecks | All three responses | Worker starts |
| --- | ---: | ---: | ---: | ---: | ---: |
| All | 284 → 235 | 113 → 33 | 0 → 9 | 113 → 42 | 54 → 63 |
| Code | 132 → 116 | 57 → 20 | 0 → 6 | 57 → 26 | 26 → 31 |
| Engagement | 152 → 119 | 56 → 13 | 0 → 3 | 56 → 16 | 28 → 32 |
| Claude | 136 → 127 | 47 → 16 | 0 → 3 | 47 → 19 | 33 → 32 |
| Codex | 148 → 108 | 66 → 17 | 0 → 6 | 66 → 23 | 21 → 31 |
| Rule confirmed | 101 → 87 | 34 → 11 | 0 → 5 | 34 → 16 | 16 → 23 |
| Rule changed | 183 → 148 | 79 → 22 | 0 → 4 | 79 → 26 | 38 → 40 |
| Low effort | 115 → 61 | 56 → 6 | 0 → 1 | 56 → 7 | 17 → 18 |
| Medium effort | 98 → 97 | 39 → 16 | 0 → 5 | 39 → 21 | 20 → 24 |
| High effort | 71 → 77 | 18 → 11 | 0 → 3 | 18 → 14 | 17 → 21 |

Across 21 comparable pairs, refusals while active or waiting on a report went from 9 to 0. Refusals associated with an unknown or stale request went from 11 to 3. The updated controller returned 3 waits and 6 requests to recheck. The previous version used errors for those states. Tool responses without a receipt went from 0 to 0. These counts cover the specialist tool. They exclude plan editing, user decisions and ordinary provider operations.

| Group | First launch (s) | First correct field (s) | Mean total (s) | Total tokens | Estimated cost |
| --- | ---: | ---: | ---: | ---: | ---: |
| All | 36.9 → 28.1 | 53.8 → 47.9 | 80.9 → 73.0 | 6,322,804 → 5,468,157 | $0.5873 → $0.5901 |
| Code | 36.5 → 28.3 | 50.4 → 49.0 | 80.5 → 72.3 | 3,252,840 → 2,681,270 | $0.2404 → $0.2944 |
| Engagement | 37.3 → 27.8 | 56.9 → 46.8 | 81.3 → 73.7 | 3,069,964 → 2,786,887 | $0.3469 → $0.2957 |
| Claude | 27.4 → 24.9 | 42.0 → 40.4 | 65.5 → 61.1 | 4,187,658 → 3,642,675 | $0.4606 → $0.4202 |
| Codex | 53.2 → 33.5 | 74.1 → 60.6 | 101.5 → 88.9 | 2,135,146 → 1,825,482 | $0.1267 → $0.1699 |
| Rule confirmed | 44.3 → 25.8 | 50.1 → 37.7 | 76.3 → 64.3 | 2,735,919 → 2,161,926 | $0.2485 → $0.2115 |
| Rule changed | 31.6 → 29.7 | 56.5 → 55.3 | 84.4 → 79.6 | 3,586,885 → 3,306,231 | $0.3388 → $0.3787 |
| Low effort | 25.2 → 21.8 | 42.0 → 36.7 | 73.6 → 57.1 | 2,024,908 → 1,409,590 | $0.1658 → $0.1537 |
| Medium effort | 42.0 → 25.7 | 55.5 → 41.9 | 80.6 → 71.0 | 2,219,986 → 1,927,948 | $0.1929 → $0.1885 |
| High effort | 42.8 → 37.0 | 63.7 → 66.0 | 89.9 → 94.3 | 2,077,910 → 2,130,619 | $0.2286 → $0.2480 |

First launch was measurable in 19 pairs. The first correct field was measurable in 19. It can be an intermediate value from the lead or a worker. It does not certify the rest of the answer. Total tokens include cached tokens. Matched cost per verified result was $0.0489 → $0.0422. One previous final section disagreed with a comparable accepted review. No disagreements were observed in the updated matched sample. Missing or unrecognized sections are excluded from this measure.

## What improved and what remains uncertain

**The lead spent less time coordinating work.** Across the 21 completed pairs, specialist requests fell 17.3% and outright refusals fell 70.8%. Combining refusals with the new wait and recheck responses gives a 62.8% reduction. The lead still has to make valid requests. The three remaining stale or unknown requests were two retirements and one acceptance.

**Results varied by workload.** Both versions gave 16 fully correct answers within the same 21 completed pairs. On all 24 planned sessions the count fell from 17 to 16, including one previous and three updated sessions stopped by the guards. Correct answers on changed rules rose from eight to ten out of twelve. Confirmed rules fell from nine to six. On code work, two low-effort Claude answers missed the exact name of the rule even though both independent checks passed. The different score on the final answer shows why worker acceptance alone is insufficient.

**Verification improved overall.** Distinct accepted checks supporting both sections rose from 13 to 16 of the 24 planned sessions. Fully verified handoffs increased from 12 to 14. Engagements improved from six to nine and code fell from six to five. An intermediate check cannot prove that the lead delivered the entire answer correctly.

**Model effort alone did not predict performance.** Average time to the first correct field fell 11.1% in pairs with that measurement. On completed pairs, mean wall time fell 9.7% and tokens fell 13.5%. Estimated spend rose 0.5%, while spend per fully verified handoff fell 13.9%. The matched Codex comparisons launched ten more workers and used more estimated spend. High effort also incurred more requests, spend and time in this sample. The evidence does not justify automatically raising all teams to high effort.

## Limits and development history

We compared the previous dev at `49042f7e` with the handoff controller at `2ae63d79` for low and high effort. Medium also included the unconfirmed-shutdown fix at `ea4e4745`, covered separately by the bridge tests. The earlier medium-effort trial compared 8 pairs. The first iteration reduced launch delay, but 43 refusals remained, versus 39 on the previous version. That exposed a misleading request to wait for a report on a draft that had never launched. We separated waiting, pending drafts and failed reports, then measured the new version. The final medium comparison reuses its previous-dev controls and excludes the eight earlier candidate records from the score. The high-effort comparison measured the candidate first. Low and medium measured the control first. Later measurements added more detailed refusal categories. The guardrails, scoring keys and initial tasks stayed fixed.

Stopped sessions in the comparison were `previous codex code stable high` (adaptive-lead-turn-limit), `updated codex code stable high` (adaptive-tool-call-refused), `updated codex engagement stable high` (adaptive-lead-turn-limit), `updated codex code stable low` (adaptive-lead-turn-limit). Each stays in its planned outcome denominator.

Across 56 live attempts in this study, including development and guard stops, 56 recorded estimated costs totaling $1.5715. The 48 final records account for $1.3161. A stop can omit late usage. Invoiced costs can differ. These figures exclude development assistants and earlier studies.

One case per combination and version cannot establish general performance. The same tasks were used during development. Provider caching, host load, simultaneous local test work and variable model behavior affect the comparison. The replay is stronger evidence about deterministic controller behavior. The user-facing outcome still depends on the lead and the delivered evidence.

## How to reproduce the checks

The two offline comparisons load the other revision’s code on this machine. Use a trusted checkout with dependencies installed. Both commands support `--json`.

```powershell
node scripts/bench-adaptive-handoffs.mjs --baseline <trusted-49042f7e-checkout>
node scripts/bench-adaptive-work.mjs --baseline <trusted-49042f7e-checkout>
node scripts/bench-project-memory.mjs
node scripts/bench-session-loops.mjs --output <new-output-folder>
node scripts/smoke-loop-proxy.mjs
node scripts/smoke-loop-codex-proxy.mjs
node scripts/smoke-loop-codex-proxy.mjs --capped
```

The three proxy checks require local adapter executables and bind only to loopback. See [the operating guide](../../docs/design/session-loops.md#when-a-report-is-delayed) and [the existing live procedure](./MEASUREMENTS.md#reproduction) for guardrails. Paid provider calls require explicit consent.

Use the same measurement modules in both checkouts. The final comparison adds timing, bounded specialist outcome categories and evidence agreement. No prompts, reports or connection secrets are needed in the saved JSON. Use one round per effort with `--holdout`. For normalized results named `ROUND-ARM-PROVIDER-KIND-VARIANT-EFFORT.json`, run the offline scorer as follows.

```powershell
node scripts/bench-adaptive-report.mjs <folder> hl:low:holdout hm:medium:holdout hh:high:holdout
```
