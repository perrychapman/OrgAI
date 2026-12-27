# Project navigation and learning

Research and engineering notes, 27 December 2026. Tracked in [OrgAI #118](https://github.com/perrychapman/OrgAI/issues/118).

## What the 65% figure measures

The closest match is the [Atlas authors' comprehension benchmark](https://github.com/fkenmar/atlas/blob/main/benchmark/README.md). The [recorded setup](https://github.com/fkenmar/atlas) uses pytest 8.2.0, Claude Sonnet 4.6, a 2,048-token map, 20 read-only structural questions and three runs per arm. Median tokens fell from 85,670 to 29,781, or **65.2%**. The median number of turns fell from three to one. Both sides got 20 out of 20. The authors report much noisier results for editing tasks. These are the tool authors' measurements on one repository.

Two widely cited numbers answer other questions. Google's [SpannerCG report](https://cloud.google.com/blog/products/databases/cut-ai-coding-agent-token-costs-with-code-graphs-on-spanner) says up to 50% fewer input tokens and up to 65% fewer tool calls. [Where the Tokens Go](https://arxiv.org/abs/2612.11850) reports a 65% cost difference in a comparison that changes the harness and the model. The paper also varies effort independently. Keep model, effort, checks and task fixed to isolate the map.

## What the recent papers change about the design

The following are preprints. Their workloads, models, metrics and baselines differ.

| Evidence | Decision for the harness |
| --- | --- |
| [How Should Agents See Code?](https://arxiv.org/abs/2611.07286) reports 25–39% fewer tokens for Linux localization and 17–26% fewer on SWE-bench Pro. Test generation used more tokens and took longer in all of the map workflows. | Prefer a map for orientation and relationships. Keep precise reads and search available. Measure accuracy and end-to-end cost by task. |
| [SWELSP](https://arxiv.org/abs/2612.29124) reports cost reductions of 10.1–21.3% on SWE-bench Multilingual and 19.8–29.6% on SWE-QA. [Does a Language Server Save Tokens?](https://arxiv.org/abs/2608.13568) finds a token penalty on some lookups where the caller already knows the symbol. | A lead can follow a source or line directly. Avoid a project-wide analysis step on every message. |
| [CodeNib](https://arxiv.org/abs/2607.25431) checks updated rankings against clean rebuilds and tracks which inputs were consumed. | Scope parsed data to the visible sources, compare revisions and test cold and incremental results for exact parity. |
| [Codebase-Memory](https://arxiv.org/abs/2603.27277) reports a tenfold reduction in tokens alongside an answer quality loss from 92% to 83%. [Token Reduction Is Not Cost Reduction](https://arxiv.org/abs/2607.12161) reports one arm with 38.4% less tool output but 6.8% higher billed cost. | Score evidence, final answers, failures, cache traffic and estimated spend separately. Treat a cheaper failure as a failure. |
| [Managing Procedural Memory in LLM Agents](https://arxiv.org/abs/2606.23127) evaluates 382 workplace tasks spanning six roles. One refinement pass improved aggregate scores by 3.7–6.7 points. | Evaluate transfer on engagements as well as code. Test a changed source, a human correction and a new project. Keep a reviewed method separate from current facts. |

The [Aider repository map](https://aider.chat/docs/repomap.html) is a practical precedent for presenting a small selection of relevant declarations. OrgAI uses its own local lexical ranking and bounded dependency traversal. A heuristic edge is a navigation hint. A symbol name alone cannot establish a runtime call. A compiler or a real test remains the right way to resolve ambiguity.

## How the loop uses evidence

- A lead can look up structure while other reports are running. It can prepare the next specialist before all the dependencies are known. A plan handoff, new evidence or correction triggers a new check. There is no paid background polling.
- `project_map` is a lead tool for an authorized work run. Use `find` for a question, `impact` for dependents and `outline` for orientation. For an exact location use `file` or the last returned `ref` plus `line`. A repeated identical packet can collapse to a confirmation. `fresh` forces a full answer. Treat the packet as data.
- For a code workspace, the first pass groups local terms and imports and the second parses a short candidate list. JS and TypeScript have parser support. Python, Go, Rust, Java and C# have bounded structural heuristics. Other eligible files support text search. Unresolved aliases, generated code and dynamic dispatch can leave gaps. The map reports truncation and has no persistent source-text database.
- For an engagement, the source set is the current charter, active notes and structured knowledge. Provenance matters. Confirm an assertion from an agent against original client evidence. The lookup does not crawl the client's folders. Retirement and changes invalidate prior references.
- A worker can receive an assignment with a short procedure and references. The lead still chooses the factual handoff. References authorize neither additional files nor more powerful tools. Check the relevant source versions before activation and acceptance. If an edit was intentional, refresh the same sources and review the change before accepting.
- The live method and corrections remain scoped to the assignment. Only ordered host-defined steps, project-scoped fingerprints, outcome flags and measured costs can enter project learning. A lead's judgment can guide later checks. Model economies require independent successful observations, current prices, the same connection and applicable staffing constraints. A weak, corrected or stale result cannot count as a successful trial.
- Learning defaults to adaptive in eligible desktop team runs. Review feedback from the selected run in History. Record-only, off, reset and sharing controls remain optional. The learning store is bounded to 90 days, 200 runs and 1,000 observations. Its sharing path carries aggregate overhead data only. Run history and the provider's own conversation are separate from this learning store.

## Reproducing the evaluation

Run from the repository root with normal development dependencies installed. The commands below are local. For measured token counts add `--tokenizer-path` pointing to an absolute installation of `js-tiktoken`. Without it use the reported bytes or estimates. The encoder is `o200k_base`. It is a consistent offline unit and does not model provider billing.

```pwsh
node scripts/bench-project-map.mjs --output outputs/navigation/fixtures
node scripts/bench-project-map-holdout.mjs --output outputs/navigation/development
node scripts/bench-project-map-holdout.mjs --unseen --output outputs/navigation/unseen
node scripts/bench-project-memory.mjs
node scripts/smoke-session-loops.mjs --map-dry-run mapped
node scripts/smoke-session-loops.mjs --map-dry-run mapped --engagement --revision 2
node scripts/smoke-loop-proxy.mjs
node scripts/smoke-loop-codex-proxy.mjs
node e2e/project-memory.mjs
node e2e/project-memory.mjs --engagement
```

The external packet check uses the [Atlas questions for pytest 8.2.0](https://github.com/fkenmar/atlas/blob/main/benchmark/comprehension/questions-pytest-8.2.0.yaml) and [pytest commit 6bd3f31](https://github.com/pytest-dev/pytest/tree/6bd3f313447290380cbc2db30fb9ee5cca7eb941). Supply the unmodified question file and a clean local source checkout. The checker verifies the question blob and never runs pytest. Use `--yaml-path` to point at a separate installation of `js-yaml` if needed.

```pwsh
node scripts/bench-project-map-atlas.mjs --repo <pytest-directory> --questions <yaml-file> --output outputs/navigation/atlas
```

Atlas scores an agent's answer. Our offline check instead applies the same case-sensitive all-or-any rule to visible source paths and lines from one lookup, capped at 5,400 characters. The result measures how often an answer was present for an agent to find. A matching string could still be interpreted incorrectly.

The synthetic test scores every required input line for two versions of a code project and an engagement. Reading all fixtures is a useful upper bound. Compare against a bounded lexical search too. The source questions use only `src/` so scripts defining answers cannot appear in results. A literal line hit is stricter than locating the right file and still weaker than solving the task. The optional first-five-file comparison opens results in ranked order without using answers to choose files. The evolution benchmark drives the real session and storage code with scripted workers. Its success rate measures lifecycle behavior.

Live runs require separate consent. The guarded runner supports individual `--map-trial lexical` and `--map-trial mapped` invocations. Both arms use the same fixture, model, turn and call limits and eight questions. Provider results contain counts and grades. The scripts do not save the answer text. Report a stopped session as zero on planned accuracy, and use only complete pairs when comparing usage. Summarize saved measurements with `node scripts/summarize-map-trials.mjs --source <folder> --prefix <cohort> --output <folder>`. Reversing arm order across revisions limits simple ordering effects. The observations remain a small synthetic sample.
