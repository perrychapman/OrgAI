// Offline end-to-end controller benchmark. It imports shared production source,
// supplies scripted lead and worker responses, and uses no provider processes.
//   node scripts/bench-session-loops.mjs --output ../bench-current
// Optional lexical token counts: --tokenizer-path /absolute/path/to/js-tiktoken
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const { values: flags } = parseArgs({ options: { output: { type: 'string' }, 'tokenizer-path': { type: 'string' }, help: { type: 'boolean' } } })
if (flags.help) {
  console.log('node scripts/bench-session-loops.mjs [--output DIRECTORY] [--tokenizer-path ABSOLUTE_PATH_TO_JS_TIKTOKEN]')
} else {
  await main()
}

async function main() {
  const { inputReferenceTrial, runAdaptiveStaffing, runDispatchContention, runInvalidation, runScenario } = await import('./lib/loop-bench/scenarios.mjs')
  const tokenizer = flags['tokenizer-path']
  const encode = tokenizer ? loadEncoder(tokenizer) : null
  const temporaryRoot = resolve(tmpdir())
  const temp = mkdtempSync(join(temporaryRoot, 'orgai-loop-bench-'))
  const root = fileURLToPath(new URL('../', import.meta.url))
  const rows = []
  const invalidations = []
  const contention = []
  const adaptation = []
  const inputReferences = []
  const samples = []
  try {
    for (const kind of ['engagement', 'code']) {
      async function run(overrides) {
        const dir = join(temp, `case-${rows.length + 1}`)
        mkdirSync(dir)
        const { messages, transferPayload, ...row } = await runScenario({ kind, impact: 2, mode: 'lookahead', ...overrides }, dir)
        const payload = measure(messages.filter(message => !message.type.startsWith('probe-')), encode)
        const probes = measure(messages.filter(message => message.type.startsWith('probe-')), encode)
        rows.push({ ...row, payload, probes, transferPayload: transferPayload && measure(transferPayload, encode) })
        return dir
      }
      for (const impact of [0, 1, 2]) {
        await run({ impact, mode: 'reactive' })
        const dir = await run({ impact })
        if (impact === 2) samples.push({ kind, dir })
      }
      await run({ mode: 'existing-turn' })
      await run({ transfer: 'repeat-method' })
      await run({ transfer: 'repeat-history' })
      await run({ transfer: 'compatible' })
      await run({ transfer: 'deferred-reuse' })
      await run({ capacity: 1 })
      await run({ compaction: true })
      invalidations.push(await runInvalidation(kind, temp))
      contention.push(await runDispatchContention(kind, temp))
      adaptation.push(await runAdaptiveStaffing(kind, temp))
      const [copied, referenced] = (await inputReferenceTrial(kind, temp)).map(messages => measure(messages, encode))
      assert.ok(referenced.bytes < copied.bytes)
      inputReferences.push({ kind, copied, referenced })
    }
    verifyComparisons(rows)
    const revision = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8', timeout: 5000 }).stdout?.trim() || null
    const data = { revision, platform: process.platform, node: process.version, tokenizer: encode && 'o200k_base', rows, invalidations, contention, adaptation, inputReferences }
    const report = render(data, !!flags.output)
    if (flags.output) {
      const out = resolve(flags.output)
      mkdirSync(out, { recursive: true })
      writeFileSync(join(out, 'report.md'), report)
      writeFileSync(join(out, 'results.json'), JSON.stringify(data, null, 2) + '\n')
      for (const { kind, dir } of samples) {
        for (const wave of ['alpha', 'beta']) {
          const filename = kind === 'engagement' ? `brief-${wave}.md` : `router-${wave}.mjs`
          copyFileSync(join(dir, filename), join(out, filename))
        }
      }
      console.log(`Saved benchmark report, structured results and verified examples to ${out}`)
    } else console.log(report.trimEnd())
  } finally {
    assert.equal(dirname(resolve(temp)), temporaryRoot)
    assert.ok(basename(temp).startsWith('orgai-loop-bench-'))
    rmSync(temp, { recursive: true, force: true })
  }
}

function loadEncoder(location) {
  assert.ok(isAbsolute(location), 'pass an absolute --tokenizer-path')
  const require = createRequire(import.meta.url)
  const { getEncoding } = require(location)
  const encoder = getEncoding('o200k_base')
  return text => encoder.encode(text).length
}

function measure(messages, encode) {
  const byType = {}
  for (const { type, body } of messages) {
    const category = byType[type] ??= { messages: 0, bytes: 0, ...(encode ? { tokens: 0 } : {}) }
    category.messages++
    category.bytes += Buffer.byteLength(body)
    if (encode) category.tokens += encode(body)
  }
  const measures = Object.values(byType)
  return {
    bytes: measures.reduce((sum, m) => sum + m.bytes, 0),
    ...(encode ? { tokens: measures.reduce((sum, m) => sum + m.tokens, 0) } : {}),
    toolCalls: byType.call?.messages ?? byType['probe-call']?.messages ?? 0, byType
  }
}

function verifyComparisons(rows) {
  for (const kind of ['engagement', 'code']) {
    const forKind = rows.filter(row => row.kind === kind)
    for (const impact of [0, 1, 2]) {
      const pair = forKind.filter(row => row.impact === impact).slice(0, 2)
      assert.equal(pair.length, 2)
      assert.deepEqual(pair[0].receipts, pair[1].receipts, 'paired modes reach the same independent verification evidence')
    }
    const comparable = forKind.find(row => row.impact === 2 && row.mode === 'lookahead')
    for (const row of forKind.filter(row => row.impact === 2)) {
      assert.deepEqual(row.receipts, comparable.receipts, 'all two-impact comparisons preserve artifact checks')
      assert.ok(row.peakReports <= row.capacity)
      assert.equal(row.launches.length, comparable.launches.length)
    }
    const getTransfer = transfer => forKind.find(row => row.impact === 2 && row.mode === 'lookahead' && row.transfer === transfer).transferPayload
    assert.ok(getTransfer('reuse').bytes < getTransfer('repeat-method').bytes)
    assert.ok(getTransfer('repeat-method').bytes < getTransfer('repeat-history').bytes)
  }
}

function render(data, hasOutput) {
  const { revision, platform, node, tokenizer, rows, invalidations, contention } = data
  const printed = `| Project | Impact | Mode | Verified artifacts | Worker launches | Tool calls | Payload bytes${tokenizer ? ' | Tokens' : ''} | Start after last handoff | Finished tick |`
  const main = rows.filter(r => r.transfer === 'reuse' && r.capacity === 2 && !r.compaction)
  const samples = hasOutput ? '\nVerified examples include the [operations brief for Alpha](brief-alpha.md), [operations brief for Beta](brief-beta.md), [Alpha router](router-alpha.mjs), and [Beta router](router-beta.mjs). Full metrics and check results are in [results.json](results.json).\n' : ''
  const logical = 'Preparation takes three scripted ticks. In parallel, the two primary reports finish at ticks 4 and 8. With one slot they finish at 4 and 12. A tick is a unit of the scheduling fixture. The table reports no provider wall time.'
  const methodComparison = rows.filter(r => r.impact === 2 && r.mode === 'lookahead' && r.capacity === 2 && !r.compaction)
  const scheduling = rows.filter(r => r.impact === 2 && r.mode === 'lookahead' && r.transfer === 'reuse')
  return `# Offline session-loop benchmark

${rows.length} verified comparison runs, ${invalidations.length} invalidation cases, ${contention.length} dispatch-contention cases and ${data.adaptation.length} staffing comparisons. Working tree based on ${revision ?? 'an undetected revision'}, ${node} on ${platform}.
${samples}
The runtime used the production harness tool handlers, SessionLoop, ContinuationDriver, plan graph and staffing resolver/book. The host dispatched workers through actual specialist reservations. Scripted workers created Markdown or JavaScript artifacts, which the separate evaluators read back or executed. The fixture never starts a provider, opens a connection or changes a saved team.

## Impact, preparation and dispatch

${printed}
| --- | ---: | --- | ---: | ---: | ---: | ---:${tokenizer ? ' | ---:' : ''} | ---: | ---: |
${main.map(r => `| ${r.kind} | ${r.impact} | ${r.mode} | ${r.receipts.length} | ${r.launches.length} | ${r.payload.toolCalls} | ${r.payload.bytes}${tokenizer ? ` | ${r.payload.tokens}` : ''} | ${r.firstLaunch === null ? '—' : r.firstLaunch - r.primaryHandoff} | ${r.completionTick} |`).join('\n')}

${logical} Reactive mode waits for the two source reports and skips unnecessary preparation when impact is zero. Lookahead uses the runtime's wake-up while reports are active. Existing-turn mode assumes an already active lead can prepare from the same visible report signal and needs no additional early wake-up. The test deliberately marks a prerequisite done early. An assigned report still working blocks release until its handback. Re-evaluating the same state immediately after specialist reassessment emits no extra completion reminder for the still-open work. A released assignment also waits while a decision card is open, and repeated events do not duplicate a launch. Zero-impact lookahead retires three ticks of unused preparation and schedules no specialist.

When impact is positive, the first implementation fails the independent check. Reusing its failed method is refused. The retry receives the exact failed-check evidence and a revised method. One live correction reaches the intended worker and a duplicate is refused. On release, the one-impact fixture uses Everyday/medium and the two-impact fixture uses Deep/high; these are scripted choices observed at the staffing boundary. A different wave then uses the accepted method on Fast/low and passes a fresh independent check.

## Method transfer

| Project | Follow-up strategy | Transfer payload bytes${tokenizer ? ' | Tokens' : ''} | Reuses recorded |
| --- | --- | ---:${tokenizer ? ' | ---:' : ''} | ---: |
${methodComparison.map(r => `| ${r.kind} | ${r.transfer} | ${r.transferPayload.bytes}${tokenizer ? ` | ${r.transferPayload.tokens}` : ''} | ${r.reuseCount} |`).join('\n')}

These counts include the follow-up prepare tool call and reply plus the dispatched worker brief. The worker still receives the accepted method. The lead saves repeating it in the tool call, and the next worker does not get earlier results or failure evidence when using the reference. Repeat-history includes the method, the previous case notes, the initial signal, the failed check and the previous batch of records. Its larger difference depends on the size of that optional replay. The runtime recognizes verbatim resends as reuse too, but the extra request text still crosses the model boundary. Compatible omits both method and reference and uses the runtime's compatible-method lookup. Deferred reuse queues the next assignment during the first worker attempt and waits through its failed check, revised method and even a premature plan tick. The accepted result releases the bound successor without a new prepare call after verification.

## Original facts by reference

The lead either copies the records into the tool call or asks the controller to select their line in the current user message. The checker compares both delivered briefs byte for byte and verifies that an unrelated line stays out. Figures include the tool call, its reply and the complete worker packet.

| Project | Copied bytes | Referenced bytes${tokenizer ? ' | Copied tokens | Referenced tokens' : ''} |
| --- | ---: | ---:${tokenizer ? ' | ---: | ---:' : ''} |
${data.inputReferences.map(({ kind, copied, referenced }) => `| ${kind} | ${copied.bytes} | ${referenced.bytes}${tokenizer ? ` | ${copied.tokens} | ${referenced.tokens}` : ''} |`).join('\n')}

## Concurrency, compaction and invalidation

| Project | Slots | Compaction notices | Peak reports | First specialist tick | Finished tick | Payload bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
${scheduling.map(r => `| ${r.kind} | ${r.capacity} | ${r.payload.byType.compaction?.messages ?? 0} | ${r.peakReports} | ${r.firstLaunch} | ${r.completionTick} | ${r.payload.bytes} |`).join('\n')}

For each project, the contention check fills both slots with independent reports, then verifies that each freed slot starts exactly one queued specialist and both artifacts pass. ${contention.reduce((sum, run) => sum + run.unchangedEvents, 0)} unchanged worker events republish zero snapshots and launch zero extra specialists. Changing the prerequisite graph and later steering in-session invalidates separate drafts. All ${invalidations.reduce((sum, run) => sum + run.retiredWithoutLaunch, 0)} invalidated drafts retire with zero launch attempts despite late report completions. The compaction arm triggers the continuation driver's compaction event, recovers the accepted method's ID from the status notice, then uses it in the same live controller. This checks session-owned state across a simulated context reset. It does not exercise a provider creating or relying on a real compacted summary.

## Staffing learned during the session

Each project runs the same method and check on two configurations. The fixture supplies simulated prices and costs. On the third assignment the lead leaves staffing open. The controller uses the previously checked lower-cost configuration. The evaluator rejects a deliberately faulty fourth output. The retry and next assignment use the original configuration. Every accepted output passes the artifact check.

| Project | Configuration by attempt, in order |
| --- | --- |
${data.adaptation.map(r => `| ${r.kind} | ${r.observed.map(s => s.model.split('/').pop() + '/' + s.effort + (s.accepted ? '' : ' (failed)')).join(' → ')} |`).join('\n')}

## What the metrics cover

Engagement verification checks the brief's audience, format, wave, exact region/count/owner/date rows and privacy/length rubric. Code verification imports and executes the delivered module against release input, empty input, unknown teams, closed/pending incidents, ordered duplicates and unchanged inputs. The benchmark verifies behavior on these fixtures. The scripted lead decides which opportunity is worth preparing and knows how to revise the method. Model judgment, artifact quality outside the rubric, adapter transport, real permission cards, worktree integration and billing need other evidence.

Measured text includes the user brief, intermediate signal, handbacks, harness call names and arguments, replies, nudges, guidance, compaction notices and worker packets. Deliberately refused guard probes are tracked separately from the comparison totals.${tokenizer ? ' Token counts apply o200k_base to each captured message independently.' : ''} The benchmark excludes provider prompts, tool schemas, thread history replay and caching, hidden reasoning, and provider-side overhead. A launch-free abandoned draft still uses lead context and can consume preparation time. Avoiding a separate model wake-up is plausible when the lead already has a relevant handback, while proactively checking low-likelihood opportunities can add traffic without advancing an artifact.
`
}
