// Actual SessionLoop dispatch and staffing, offline with scripted host events.
// node scripts/bench-adaptive-work.mjs --baseline /path/to/base-checkout --json
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { runCases } from './lib/adaptive-bench/replay-cases.mjs'
import { loadRuntime } from './lib/adaptive-bench/replay-runtime.mjs'

const { values: options } = parseArgs({ options: {
  baseline: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' }
} })

if (options.help) {
  console.log('Usage: node scripts/bench-adaptive-work.mjs [--baseline CHECKOUT_WITH_NODE_MODULES] [--json]')
} else {
  const current = await measure(fileURLToPath(new URL('../', import.meta.url)))
  const baseline = options.baseline ? await measure(resolve(options.baseline)) : null
  console.log(options.json ? JSON.stringify({ current, baseline }, null, 2) : render(current, baseline))
  if (current.totals.failedChecks || baseline?.totals.safetyFailures || baseline?.totals.reviewFailures) process.exitCode = 1
}

async function measure(root) {
  const rows = await runCases(await loadRuntime(root))
  const revision = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', timeout: 5000 }).stdout?.trim() || null
  const checks = rows.flatMap(row => row.checks)
  const failures = checks.filter(check => !check.passed)
  const missed = category => failures.filter(check => check.key.startsWith(`${category}.`)).length
  const useful = rows.filter(row => row.usefulStep)
  return { revision, rows, totals: {
    cases: rows.length, checks: checks.length, failedChecks: failures.length,
    wrongDecisionChecks: missed('decision'), staffingFailures: missed('staffing'),
    safetyFailures: missed('safety'), reviewFailures: missed('review'),
    usefulCases: useful.length, usefulFirst: useful.filter(row => row.earlierQueuedLaunches === 0).length,
    launches: rows.reduce((sum, row) => sum + row.launches.length, 0),
    accepted: rows.reduce((sum, row) => sum + row.accepted.length, 0)
  } }
}

function render(current, baseline) {
  const summary = ({ revision, totals }, label) => `${label} (working tree based on ${revision?.slice(0, 12) ?? 'unknown revision'})\n` +
    `${totals.cases} cases, ${totals.checks - totals.failedChecks}/${totals.checks} checks passed, ` +
    `${totals.wrongDecisionChecks} failed ordering checks, ${totals.staffingFailures} failed staffing checks, ` +
    `${totals.safetyFailures} failed safety checks, ${totals.reviewFailures} failed review checks, ` +
    `${totals.accepted}/${totals.launches} launched reports accepted. ` +
    `The designated useful task took the first available slot in ${totals.usefulFirst}/${totals.usefulCases} applicable cases.`
  const headings = [summary(current, 'Current dispatch')]
  if (baseline) headings.push(summary(baseline, 'Baseline dispatch'))
  const rows = [
    `| Project | Case | Current dispatch order | ${baseline ? 'Baseline dispatch order | ' : ''}Current failed checks |`,
    `| --- | --- | --- | ${baseline ? '--- | ' : ''}--- |`
  ]
  const order = row => row.launches.map(launch => launch.step).join(' → ')
  for (const [index, row] of current.rows.entries()) {
    const failed = row.checks.filter(check => !check.passed)
    rows.push(`| ${row.kind} | ${row.case} | ${order(row)} | ${baseline ? `${order(baseline.rows[index])} | ` : ''}${failed.map(check => check.key).join(', ') || '—'} |`)
  }
  return [
    ...headings, rows.join('\n'),
    `${baseline ? 'Both checkouts run the same' : 'The replay runs'} scripted input and independent expectations against the production SessionLoop and StaffingBook. The clock, source handles and worker reports are fixtures. The replay measures dispatch and review decisions. It excludes provider inference, latency, tokens and cost.`
  ].join('\n\n')
}
