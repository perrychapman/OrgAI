# Evaluation of project memory and navigation

Measured on Windows, 27 December 2026. See [research and reproduction](../../docs/agent-notes/project-memory-research.md) and [the desktop review](./DESIGN_REVIEW.md).

## Navigation with signed-in providers

The comparison uses native Claude Haiku 5.5 and GPT-6 Luna through the desktop runtime. Only synthetic fixtures were sent. Each comparison has two project kinds, two revisions and two providers. Each arm covers eight questions per session, two at each complexity. Three rounds reverse the order of search and map across revisions and alternate the starting order. No session receives extra credit for containing expected words in an incorrect value.

The tables pool three rounds (`shapeA-`, `shapeB-`, `shapeC-`). Add up paired tokens and costs before calculating percentages. Average timing by completed session and lookup size by query. To score saved runs, use `node scripts/summarize-map-trials.mjs --source <folder> --prefix shapeA- --output <folder>/shapeA` and change the prefix and output for each round. Each prefix identifies one 16-session matrix. The separate `explicit-` probe used `--explicit-values` in both arms.

| Group | Search, planned | Map, planned | Complete pairs | Search, matched | Map, matched | Fewer tokens |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All | 181/192 | 172/192 | 23/24 | 174/184 | 172/184 | 19.7% |
| Code | 88/96 | 81/96 | 11/12 | 81/88 | 81/88 | 19.4% |
| Engagement | 93/96 | 91/96 | 12/12 | 93/96 | 91/96 | 20.0% |
| Claude | 90/96 | 89/96 | 12/12 | 90/96 | 89/96 | 18.4% |
| Codex | 91/96 | 83/96 | 11/12 | 84/88 | 83/88 | 20.5% |

| Questions | Search | Map | Balanced worker defaults observed separately |
| --- | ---: | ---: | --- |
| Simple | 44/48 | 46/48 | Fast / low |
| Standard | 48/48 | 46/48 | Everyday / medium |
| Complex | 48/48 | 46/48 | Everyday / high |
| Critical | 41/48 | 34/48 | Deep / high |

Every planned question stays in the accuracy denominator. An incomplete session scores zero. Timing, cost per answer and tokens compare only complete pairs. Both arms received a map-shaped tool with the same schema and response budgets. The control returned lexical windows. Roles, budgets and available tools were held fixed. This estimates the effect of navigation under specific prompts. It does not establish the effect of adding the tool to an unmodified production session.

| Complete pairs only | Search | Map |
| --- | ---: | ---: |
| Visible evidence contains every required line | 163/184 | 183/184 |
| Mean characters per lookup | 2,488 | 1,323 |
| Total tokens including caches and output | 1,209,165 | 971,246 |
| Estimated cost | $0.057682 | $0.045511 |
| Estimated cost per correct answer | $0.000332 | $0.000265 |
| Mean session duration | 29.82 s | 30.62 s |

The final map used **19.7% fewer total tokens** and **20.2% less estimated cost per correct answer** on the matched pairs. It took 2.7% longer on average. The three rounds saved 20.6%, 19.3% and 19.1% of tokens. In the second round a Codex code session completed all eight lookups but exhausted the fixture's 12-call allowance. It contributes zero correct answers to the planned score.

The differences matter most on ambiguous questions. All 12 matched map misses were on a public entry point and an engagement ownership question. The public module exports both a direct caller and a batch wrapper. The exact key accepts only the direct function name. The engagement key accepts only the two names in order. In a separate 16-session probe with `--explicit-values`, both methods received a more precise answer format for one question per project. With source data, grades and keys unchanged, the map scored **64/64** and search scored **63/64**. Both critical questions passed in every session. The map used 9.7% fewer total tokens in that probe. These results are separate from the original answers.

On a default code project, adding the tool schema and navigation instructions was about 268 input tokens on the Claude lead and 266 on the Codex lead. The comparable single-assistant estimates were 244 and 242 tokens. The measured implementer prompt grew by zero tokens. These counts compare serialized definitions and role text in the same harness with the map enabled and disabled. Parts of a real session can be cached. Known narrow targets are usually better served by direct reading.

The first exploratory version got 42/64 planned answers on the map and 55/64 with search. Narrowing graph expansion, resolving ambiguous symbols and shortening the results improved evidence selection. In the next three rounds, the map delivered all required lines on 168/168 matched questions, but exact answers were 139/168 versus 146/168. Those runs used 18.6% fewer tokens and 15.2% lower estimated cost per correct answer. Most missed answers included expected terms within longer values. Those terms alone do not prove the answer was correct. The following revision clarified that structured fields should contain only requested values. The task prompts, strict grader and per-call ceilings for the synthetic tasks were unchanged. Reused questions make these development measurements. Timing and choices vary by run.

## Goals without delegation instructions

These trials used three separate tasks per session and different fixtures from navigation. The lead owned the plan, staffing and review. Each effort column scores 12 tasks in four sessions. Worker tiers and efforts varied independently. Failed sessions count as zero. Stopped calls may have incomplete cost estimates.

| Round | Finished | Low | Medium | High | Correct | Estimated spend |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Initial | 12/12 | 11/12 | 12/12 | 12/12 | 35/36 | $0.092279 |
| Ordered replay | 12/12 | 12/12 | 11/12 | 12/12 | 35/36 | $0.111952 |
| Planning cue | 12/12 | 12/12 | 10/12 | 12/12 | 34/36 | $0.108707 |
| Separate completion check | 9/12 | 9/12 | 8/12 | 9/12 | 26/36 | $0.103170 |
| Check at handoff | 11/12 | 12/12 | 12/12 | 9/12 | 33/36 | $0.145133 |
| Four-turn diagnostic | 12/12 | 11/12 | 11/12 | 12/12 | 34/36 | $0.146161 |

The round with a separate completion check had three incomplete sessions, including two turn refusals and a timeout. The final controller checks for uncovered sequences during the existing handoff when a specialist reports. Planning-only work can still get one verification challenge. The first five rounds have a three-worker-turn test guard. The last row uses the separately enabled fourth turn within the same synthetic project. The app honors its configured limits. A low- or medium-effort lead sometimes missed state or cutoff rules. The sample is too small to select a universal effort setting.

## Local retrieval

Each question has a fixed character budget. Counts use o200k_base on the serialized request and packet. Source scanning, model reasoning and the tool schema are outside this table. The offline lexical baseline returns a file name and line number for each hit. The live runner groups lines under file names in both arms.

| Source set | Search | Map | Search tokens | Map tokens |
| --- | ---: | ---: | ---: | ---: |
| Code and engagement fixtures, complete evidence | 28/32 | 32/32 | 31,067 | 9,936 |
| OrgAI development set, literal lines | 4/35 | 20/35 | 13,101 | 11,802 |
| OrgAI second set, literal lines | 4/42 | 18/42 | 12,981 | 11,643 |
| pytest 8.2.0, answer strings in packet | 9/20 | 17/20 | 29,413 | 21,373 |

The second OrgAI set was written separately and scored at 16/42 map lines on first use. A correction to discovery of source modules inside folders called `outputs` raised the result to 18/42. Sensitive file exclusions still count against recall. Opening up to the first five ranked files would expose 24/42 lines from the map and 16/42 from search. The development set reached 33/35 and 16/35 respectively. This extra inspection is separate from the packet totals.

Reading every synthetic file used 56,640 tokens. That is an upper bound on unnecessary reading. All 16 revised cases produced the same packets as a clean rebuild. On the real questions, the first output and a repeated index query matched for all 24 cases.

On Windows with 50 synthetic project control folders, a cold whole-repository lookup took 16.72 s, a repeat took 1.54 s and a new session using the idle index took 1.65 s. A follow-up by source reference took 42 ms. A concurrent test with missing control roots took up to 32.74 s cold. These single-machine observations include host access checks. First use on large or busy workspaces remains a limitation.

## Learning over time

The [offline lifecycle benchmark](../../scripts/bench-project-memory.mjs) exercised eight lanes covering both project types and all four specialist complexities. All 56 scripted runs completed with the expected review and model selection. All eight unchanged follow-ups used prior checks. All eight source revisions prompted comparison. All 56 repeated lookups returned compact confirmations, avoiding 6,588 bytes. The test also verifies correction, forgetting, reset and isolation between projects.

The Claude Messages and Codex Responses proxy tests used genuine local adapter processes with synthetic loopback gateways and fake credentials. They covered evidence binding, denial of invented references, worker isolation and transcript redaction. A critical Codex assignment used Deep/high when eligible and Everyday/medium under a tighter ceiling. One capped fixture had an isolated transcript-count mismatch. Seven diagnostic reruns preserved the expected six calls and the recorded worker limits. The mismatch was not reproduced. No live enterprise gateway was tested.

## Guardrails and interpretation

The harness checks access, role grants, revisions, prices, capacity and approvals again where work starts. The review found and fixed a pending-slot race, stale result acceptance, quoted credentials in excerpts, late proxy cost attribution and a missing catalog-less budget fallback. Unknown credentials and secret fragments assembled by source expressions are an inherent limitation of pattern filtering.

The benchmark records provider usage or computed estimates. Subscription prices, charged amounts and account quotas may differ. Controls that exceeded call limits, invalid formats and stopped sessions remain visible. These data inform routing decisions and do not promise a percentage of savings across projects.

Across this extension, 212 live synthetic sessions including pilots and nine stopped attempts recorded about **$1.02** in usage estimates. This is the sum of the observed cost when available and the last run estimate otherwise. The initial metering pilots used incomplete SDK counters. Late or unpriced usage on stopped calls may be missing. These numbers exclude the preceding specialist implementation and the development assistant's own usage.
