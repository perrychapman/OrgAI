# Specialist handoffs and delivery checks

[Issue 120](https://github.com/perrychapman/OrgAI/issues/120) · [How the lead handles a delay](../../docs/design/session-loops.md#when-a-report-is-delayed)

The Windows trials compare `26c7ecfe` with `5f85edc6`. Verified outcomes rose from 14 to 20 of 24 when the user required two checks. With discretionary staffing they rose from 13 to 19 of 24. The automatic behavior needs no new setting.

## Where fewer turns helped

| Controlled exercise | Previous | Updated |
| --- | ---: | ---: |
| Reminders before an input or review changed | 36 | 6 |
| Resumed when the event arrived | 6 / 6 | 6 / 6 |
| Delivery, interruption and CI checks | 2 / 14 | 14 / 14 |
| Existing versioned handoff checks | 12 / 12 | 12 / 12 |
| Generated code and engagement artifacts passing verification | 48 / 48 | 48 / 48 |
| Tokens across the 26 scripted runs | 41,659 | 41,835 |

Six replays gave the lead six chances to act on unchanged work, then supplied a real event. Each project type covered a promised input, an unclear blocker and a returned review. A second evaluation during the same turn must never add a reminder. A separate test delivers two reports while the last available turn is being saved.

Scripted runs count captured messages with `o200k_base` and exclude provider wrappers. The scheduling replay passed 296 checks in 38 cases. The most useful ready task got the first available slot in all 32 scored cases. All 56 memory runs completed across four complexity levels, including eight source invalidations and eight safe recalls.

### Source lookup

In 12 holdout queries at `737fc592`, the map found 18 of 42 target lines versus four for text search. It ranked a relevant file first eight times versus three. Lookup traffic fell 10.3% from 12,981 to 11,643 tokens. Median query time rose from 594 to 848 ms. Eight map results still lacked required lines. These figures measure lookup traffic only.

## Live results

Each pair used the same provider, effort, project type and update. Claude Haiku 5.5 and GPT-6 Luna led the main comparisons. The lead chose its workers within the existing limits. Stops count as failures.

Counts read from previous to updated. Tokens, time and estimated cost compare the same completed pairs. Positive percentages mean more usage or time.

| Assignment | Pairs | Correct final | Verified | Both measured | Tokens | Time | Est. cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Lead chooses · All | 24 | 18 → 20 | 13 → 19 | 22 | -25.3% | -5.4% | -44.3% |
| Lead chooses · Code | 12 | 9 → 10 | 9 → 10 | 11 | +1.1% | +13.2% | +23.7% |
| Lead chooses · Engagement | 12 | 9 → 10 | 4 → 9 | 11 | -40.3% | -19.7% | -63.4% |
| Lead chooses · Claude | 12 | 11 → 12 | 6 → 12 | 12 | -37.8% | -35.8% | -57.8% |
| Lead chooses · Codex | 12 | 7 → 8 | 7 → 7 | 10 | -0.6% | +6.4% | -11.4% |
| Two reviews · All | 24 | 18 → 21 | 14 → 20 | 21 | -8.2% | -1.1% | +6.7% |
| Two reviews · Code | 12 | 8 → 11 | 5 → 10 | 11 | -15.2% | -3.1% | -0.2% |
| Two reviews · Engagement | 12 | 10 → 10 | 9 → 10 | 10 | +1.2% | +1.5% | +14.6% |
| Two reviews · Claude | 12 | 10 → 12 | 9 → 12 | 12 | -1.6% | +7.8% | +14.3% |
| Two reviews · Codex | 12 | 8 → 9 | 5 → 8 | 9 | -21.3% | -8.6% | -14.7% |

**Lead chooses staffing** requires a correct initial answer and follow-up. A JavaScript export and a printed-materials decision had stable and changed variants. These runs used `060f5c1a`. We checked all eight inputs against the release. Format handling was identical and none triggered the later advice for explicitly requested reviews.

**Two reviews** requires a correct final object and distinct accepted checks of two sections by different workers. The [cases](../../scripts/lib/adaptive-bench/transfer.mjs) cover a formula compiler and a mobile reading program. [Tests](../../scripts/lib/adaptive-bench/transfer.test.mjs) independently derive the expected values. Changed facts require fresh evidence.

| Assignment | Both measured | Tokens per run | Elapsed per run | Est. cost per run | Workers per run | Refusals per run |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Lead chooses | 22 | 85,743 → 64,080 | 43.5 s → 41.1 s | $0.0048 → $0.0027 | 0.41 → 0.09 | 0.14 → 0.05 |
| Two reviews | 21 | 311,634 → 286,015 | 84.0 s → 83.1 s | $0.0274 → $0.0292 | 3.05 → 3.05 | 2.24 → 2.00 |

With discretionary staffing, six correct preliminary answers on the control later lost compliance, compared with zero on the update. Workers fell from nine to two across completed pairs. Claude accounted for the verification gain. Codex verified 7 of 12 on both builds. Each had one startup timeout.

With two reviews, confirmations improved from 9 to 10 of 12 with 21.2% fewer tokens on 10 measured pairs. Changes improved from 5 to 10 of 12 with 2.2% more tokens and 20% higher estimated cost on 11 measured pairs. Mean time to the first correct field increased from 46.5 to 48.4 seconds. Specialist calls fell from 259 to 225, refusals from 47 to 42 and stale-version refusals from nine to eight. Neither build refused work in progress in the matched sample.

Including recorded usage on stopped attempts, the required-review set cost an estimated $0.631 versus $0.677, or **$0.045 versus $0.034 per verified outcome**. The updated build hit its tool cap once. The control hit the lead-turn cap twice. A more prescriptive reminder naming the evidence field verified 17 of 24 using the same controls. Across 19 cases where all three completed, the control, selected reminder and alternative used 6.09, 5.63 and 6.51 million tokens respectively.

Counts include fresh input, output, cache writes and cache reads. Excluding cache reads, required-review tokens rose 5.8%. Catalog estimates may differ from subscription billing. Startup and competing local workloads can affect timing.

## Model selection

The calibration at `737fc592` held effort at medium and varied the lead tier. Each row covers eight pairs. Updated estimates per verified outcome, including recorded stops, were $0.029, $0.149 and $0.271 respectively.

| Assignment | Pairs | Correct final | Verified | Both measured | Tokens | Time | Est. cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fast | 8 | 7 → 8 | 7 → 7 | 7 | +8.8% | +8.7% | +3.0% |
| Everyday | 8 | 5 → 6 | 4 → 6 | 5 | +22.4% | +14.6% | +14.8% |
| Deep | 8 | 6 → 8 | 5 → 7 | 6 | -11.3% | +4.3% | +0.5% |

The tier override is for authorized benchmarks. Assignment routing still considers complexity, current evidence, role limits and explicit choices. A connection timeout alone must not raise reasoning effort. Small repeated samples do not establish a universal best model.

## Earlier experiments

A focused Claude retest went from 5/8 to 8/8 after clarifying how to combine reviewer objects. Previously, two responses included a complete answer followed by partial objects. The scorer reads the last object. A subsequent comparison at `737fc592` verified 17/24 versus 19/24 on its control and spent 50.9% more tokens on 16 measured pairs. This motivated the plan-update change.

Control performance varied across repetitions. The first unseen transfer set verified 21/24 on the control and 14/24 on the initial change. Another iteration scored 13/24 and 14/24 with fresh controls. These pilots are separate from the release comparison. Prose pattern matching was excluded as an unreliable measure of meaning.

Delayed local Claude and Codex gateway tests covered reassessment, evidence and the Codex role ceiling. The enterprise Databricks endpoint on the other computer remains unverified.

## Reproduction

Use a second trusted checkout at `26c7ecfe` with its dependencies installed. Replace the example path below. The replay commands use scripted responses.

```powershell
node scripts/bench-verified-delivery.mjs --baseline ..\control --json
node scripts/bench-adaptive-handoffs.mjs --baseline ..\control --json
node scripts/bench-adaptive-work.mjs --baseline ..\control --json
node scripts/bench-project-memory.mjs
node scripts/bench-session-loops.mjs --output ..\loop-replay
```

Add `--tokenizer-path` with the absolute path to `js-tiktoken` 1.0.21 for lexical counts. For the live transfer comparison, use identical benchmark scripts on both checkouts. Preserve the same provider login, model, effort, budget and fixture. Live calls require the account owner's explicit permission. These examples spend tokens.

```powershell
node scripts/smoke-session-loops.mjs --yes --provider claude --model claude-haiku-5-5 --lead-effort medium --adaptive-trial stable --transfer --budget 0.65
node scripts/smoke-session-loops.mjs --yes --provider codex --model gpt-6-luna --lead-effort high --adaptive-trial change --transfer --engagement --budget 0.65
```

Use `--lead-tier everyday` or `--lead-tier deep` with the matching exact model and a budget up to 1.25 for the stronger-lead comparison. The runner verifies the effective provider model. The separate discretionary-staffing study used a frozen local evaluation overlay and is excluded from the transfer runner.
