# Specialist routing measurements

These checks were run on Windows on 27 December 2026. The cases are synthetic. The [runtime description](../../docs/design/session-loops.md) explains the safeguards and reproduction commands.

## Does the lead get the right answer?

The final goal-only comparison gave each lead a single request with three related outcomes, without specifying tools, delegation, a model or the number of workers. The two projects used different cases. Each provider ran each request once per lead effort. A local checker graded the fields in the final answer independently.

| Lead effort | Claude engagement | Claude code | Codex engagement | Codex code | Total |
| --- | --- | --- | --- | --- | --- |
| Low | 3/3 | 3/3 | 3/3 | 2/3 | 11/12 |
| Medium | 3/3 | 3/3 | 3/3 | 2/3 | 11/12 |
| High | 3/3 | 3/3 | 3/3 | 3/3 | 12/12 |

The missed case in both rows was per-tenant quota accounting. Accepting a report did not guarantee the right final answer. On the high-effort Codex code run, the lead created two specialists, tried one assignment again, accepted both checked reports and delivered all three answers correctly. Some Claude runs completed without launching a worker. This is why the number of active agents is a poor success measure.

Each cell above represents a single completed session. Early pilot runs led to changes in team sizing and the check for unverified replies. One later development run stopped because the benchmark incorrectly rejected an inherited Codex effort on a subsequent turn. The corrected check requires the first effort to match and rejects attempts to change it. The timed-out run is excluded from the table.

## What did the workers do under controlled conditions?

The routing comparison ran 36 sessions, each with the same three cases for its project kind. The lead saw the tasks and planned the work. For a matched comparison, the fixture supplied identical records, methods and checks after staffing. A separate evaluator scored each worker. The six controls specified the worker configuration. For the three preferences, the lead chose how to classify each case. The model in the staffing record, the observed model and the effort sent to the provider matched in all 108 cases. The provider's internal reasoning is not visible.

| Configuration | Correct out of 12 | Estimated cost of four sessions | Mean worker time | Mean worker tokens |
| --- | ---: | ---: | ---: | ---: |
| Balanced | 12 | $0.024919 | 2.56 s | 1,372 |
| Spend less | 12 | $0.010327 | 3.50 s | 1,428 |
| Finish sooner | 12 | $0.024753 | 2.57 s | 1,371 |
| Fast, low | 8 | $0.010440 | 2.70 s | 1,365 |
| Fast, medium | 10 | $0.008454 | 3.00 s | 1,387 |
| Fast, high | 12 | $0.008413 | 3.90 s | 1,434 |
| Everyday, medium | 12 | $0.046222 | 2.59 s | 1,368 |
| Everyday, high | 12 | $0.032338 | 2.69 s | 1,371 |
| Deep, high | 12 | $0.111814 | 2.72 s | 1,367 |

All six misses occurred on Luna at low or medium effort. Raising effort on Fast was useful for calculation and state tracking. Everyday was faster than Fast/high on these cases. Finish sooner and Balanced were effectively tied. The lower observed spend for Spend less came with more worker time and more tokens. These results cannot establish speedups on larger projects, open-ended design work or other deployments.

The code cases covered a configuration lookup, quotas and a revision-aware event reducer. The engagement cases covered an account owner, an escalation queue and invoice reconciliation. The installed clients reported Haiku, Sonnet and Opus 5.5 for Claude and GPT-6 Luna, GPT-6.2 Sol and GPT-6.2 Astra for Codex. The automated verifier checked both the output shape and values. One preliminary comparison with a stalled test evaluator was excluded.

Estimates include the lead for each complete session. Worker times and tokens are separate per-worker means. Cached input, network timing, local contention and differing provider reports affect both comparisons. Reference prices were checked against [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing), [OpenAI standard pricing](https://developers.openai.com/api/docs/pricing) and the [GPT-6.2 Astra card](https://developers.openai.com/api/docs/models/gpt-6.2-astra). These figures are not billing statements.

## How much work can be avoided?

The offline runner used the production controller with deterministic lead and worker behavior. It independently checked generated briefs and executed generated JavaScript fixtures. With material work, preparing while the other reports ran moved the successor from three scripted ticks after the final handoff to the handoff itself. With no material work, the preparation was unused and no specialist ran.

| Measured payload | Engagement | Code |
| --- | ---: | ---: |
| Repeating a method → referencing it | 238 → 211 tokens | 238 → 205 tokens |
| Copying input records → selecting source lines | 628 → 489 tokens | 583 → 412 tokens |

The source-line comparison requires byte-for-byte identical worker packets. It counts the lead's tool call, reply and the delivered packet using `o200k_base`. It excludes model reasoning, schemas, provider system prompts and history replay. The staffing regression case uses simulated prices and a deliberately faulty result to verify fallback. It cannot measure billed savings.

## Proxy checks

The local protocol fixtures sent requests through OrgAI's relay using the installed Claude SDK and Codex app-server. The local responders observed custom deployment names and low and high effort. A second Codex configuration clamped the critical assignment to Everyday and medium. These checks cover routing and the request format. A remote enterprise gateway's credentials, policies, inference quality and limits remain separate.
